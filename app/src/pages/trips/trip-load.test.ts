import { describe, expect, it } from "vitest";
import { DEFAULT_THRESHOLDS } from "@/config/thresholds";
import { buildDataset } from "@/data/dataset";
import type { Trip } from "@/data/types";
import { deriveWeighbridge, type WeighmentView } from "@/data/weighbridge";
import { getSite } from "@/config/sites";
import { hubPlace } from "@/data/places";
import { loadKind, tripLoads } from "./trip-load";

const H = 3_600_000;
const place = { label: "x", lat: 0, lng: 0 };
const trip = (id: string, start: number, end: number, status: Trip["status"] = "completed"): Trip => ({
  id,
  vehicleId: "V1",
  siteId: "unit-2",
  start,
  end,
  from: place,
  to: place,
  km: 10,
  maxSpeedKmh: 40,
  status,
});
const ticket = (id: string, direction: "inward" | "outward", first: number, second?: number): WeighmentView => ({
  id,
  siteId: "unit-2",
  plate: "V1",
  vehicleId: "V1",
  direction,
  first: { time: first, kg: direction === "outward" ? 9_000 : 21_000 },
  second: second === undefined ? undefined : { time: second, kg: direction === "outward" ? 21_000 : 9_000 },
  netKg: second === undefined ? undefined : 12_000,
  material: "MS plates",
  detectionIds: [],
  cls: "ardee",
  status: second === undefined ? "in_progress" : "completed",
  exceptions: [],
  linkedDetectionIds: [],
});
const name = () => ({ name: "Unit 2", hubLabel: "x" });

describe("loaded / empty from weighbridge tickets", () => {
  // Trips from and to hub "x", the weighbridge's hub in these tests.
  const trips = [trip("A", 0, 1 * H), trip("B", 3 * H, 4 * H), trip("C", 6 * H, 7 * H)];

  it("loading (outward): the trip after left loaded out; the others ran empty", () => {
    const m = tripLoads(trips, [ticket("W", "outward", 1.5 * H, 2 * H)], name);
    expect(m.get("A")!.state).toBe("empty");
    expect(m.get("B")).toMatchObject({ state: "loaded", leg: "out", netKg: 12_000, material: "MS plates", ticketId: "W" });
    expect(loadKind(m.get("B")!)).toBe("out");
    expect(m.get("C")!.state).toBe("empty");
  });

  it("unloading (inward): the trip before arrived loaded in; the trip after left empty", () => {
    const m = tripLoads(trips, [ticket("W", "inward", 1.5 * H, 2 * H)], name);
    expect(m.get("A")).toMatchObject({ state: "loaded", leg: "in", netKg: 12_000 });
    expect(loadKind(m.get("A")!)).toBe("in");
    expect(m.get("B")!.state).toBe("empty");
  });

  it("an open loading ticket (tare only) doesn't make the next trip loaded", () => {
    const m = tripLoads(trips, [ticket("W", "outward", 1.5 * H)], name);
    expect(m.get("B")!.state).toBe("empty");
  });

  it("what a trip left with beats what it arrived with", () => {
    // B left loaded (W1) and was unloaded after arriving (W2): it counts once, as loaded out.
    const m = tripLoads(trips, [ticket("W1", "outward", 1.5 * H, 2 * H), ticket("W2", "inward", 4.5 * H, 5 * H)], name);
    expect(loadKind(m.get("B")!)).toBe("out");
  });

  it("a trip with neither end at a weighbridge unit is Not weighed", () => {
    const away = { label: "Vizag Port", lat: 0, lng: 0 };
    const t2 = [{ ...trip("A", 0, 1 * H), from: away, to: away }];
    const m = tripLoads(t2, [ticket("W", "outward", 1.5 * H, 2 * H)], name);
    expect(m.get("A")!.state).toBe("unknown");
  });

  it("a trip still on its way to a weighbridge unit is Not weighed yet", () => {
    const away = { label: "Vizag Port", lat: 0, lng: 0 };
    const m = tripLoads([{ ...trip("A", 0, 1 * H, "in_progress"), from: away }], [], name);
    expect(m.get("A")).toMatchObject({ state: "unknown" });
    expect(m.get("A")!.basis).toMatch(/on its way/i);
  });

  it("needs the loading close in time (not the day before)", () => {
    const m = tripLoads([trip("A", 0, 1 * H), trip("B", 30 * H, 31 * H)], [ticket("W", "outward", 3 * H, 3.5 * H)], name);
    expect(m.get("B")!.state).toBe("empty"); // left 26 h after the second weight
  });

  it("leaves cancelled trips untagged", () => {
    const m = tripLoads([trip("X", 4 * H, 4.1 * H, "cancelled")], [], name);
    expect(m.get("X")!.basis).toMatch(/Cancelled/);
  });
});

describe("on the generated sample data", () => {
  const NOW = new Date(2026, 10, 28, 11, 30);
  const data = buildDataset(NOW);
  const wb = deriveWeighbridge(data.weighbridge.detections, data.weighbridge.weighments, data.master.vehicles, new Set(), DEFAULT_THRESHOLDS, NOW.getTime());
  const hubOf = (id: WeighmentView["siteId"]) => ({ name: getSite(id).name, hubLabel: hubPlace(id).label });
  const m = tripLoads(data.trips, wb.weighments, hubOf);

  it("tags every trip, with loaded and empty trips present", () => {
    expect(m.size).toBe(data.trips.length);
    const states = [...m.values()].map((l) => l.state);
    expect(states.filter((s) => s === "loaded").length).toBeGreaterThan(100);
    expect(states.filter((s) => s === "empty").length).toBeGreaterThan(100);
  });

  const wbHubs = new Set(["unit-1", "unit-2", "unit-5"].map((id) => hubPlace(id as WeighmentView["siteId"]).label));

  it("tags a trip only if it starts or ends at a weighbridge unit", () => {
    for (const t of data.trips) {
      const l = m.get(t.id)!;
      if (l.state !== "unknown") expect(wbHubs.has(t.from.label) || wbHubs.has(t.to.label), t.id).toBe(true);
    }
  });

  it("every finished trip leaving or reaching a weighbridge unit is loaded or empty, never Not weighed", () => {
    for (const t of data.trips) {
      if (t.status === "cancelled") continue;
      if (wbHubs.has(t.from.label) || (wbHubs.has(t.to.label) && t.status === "completed")) expect(m.get(t.id)!.state, t.id).not.toBe("unknown");
    }
  });

  it("a plant dispatches more than it receives", () => {
    const kinds = [...m.values()].map(loadKind);
    expect(kinds.filter((k) => k === "out").length).toBeGreaterThan(kinds.filter((k) => k === "in").length);
    expect(kinds.filter((k) => k === "in").length).toBeGreaterThan(50);
  });

  it("a tagged trip starts or ends at the hub of its ticket's weighbridge", () => {
    const byId = new Map(wb.weighments.map((w) => [w.id, w]));
    for (const t of data.trips) {
      const l = m.get(t.id)!;
      if (!l.ticketId) continue;
      const hub = hubPlace(byId.get(l.ticketId)!.siteId).label;
      expect(l.basis.startsWith("Left") ? t.from.label : t.to.label).toBe(hub);
    }
  });

  it("an Ardee truck is only weighed while parked at that weighbridge's hub", () => {
    for (const w of wb.weighments) {
      if (w.cls !== "ardee" || !w.vehicleId) continue;
      const hub = hubPlace(w.siteId).label;
      // The same day's trips (overnight the sample data may move a parked truck).
      const day = new Date(w.first.time).setHours(0, 0, 0, 0);
      const own = data.trips.filter((t) => t.vehicleId === w.vehicleId && t.status !== "cancelled" && t.start >= day && t.start < day + 24 * H);
      const before = own.filter((t) => t.end <= w.first.time).sort((a, b) => b.end - a.end)[0];
      const after = own.filter((t) => t.start >= (w.second?.time ?? w.first.time)).sort((a, b) => a.start - b.start)[0];
      if (before) expect(before.to.label, w.id).toBe(hub);
      if (after) expect(after.from.label, w.id).toBe(hub);
    }
  });

  it("every Ardee ticket tags exactly one trip, so loaded tickets and loaded trips reconcile", () => {
    const uses = new Map<string, number>();
    for (const l of m.values()) if (l.ticketId) uses.set(l.ticketId, (uses.get(l.ticketId) ?? 0) + 1);
    const own = wb.weighments.filter((w) => w.cls === "ardee" && w.status === "completed");
    // A truck the sample data parks at its hub overnight may be weighed for a trip that starts the next day: allow a few.
    expect(own.filter((w) => !uses.has(w.id)).length / own.length).toBeLessThan(0.03);
    for (const n of uses.values()) expect(n).toBe(1);
  });

  it("a tagged trip is within hours of its ticket", () => {
    const byId = new Map(wb.weighments.map((w) => [w.id, w]));
    for (const t of data.trips) {
      const l = m.get(t.id)!;
      if (!l.ticketId) continue;
      const w = byId.get(l.ticketId)!;
      if (l.basis.startsWith("Left")) expect(t.start - w.second!.time).toBeLessThanOrEqual(4 * H);
      else expect(w.first.time - t.end).toBeLessThanOrEqual(1 * H);
    }
  });

  it("every loaded trip points at a completed ticket of the same vehicle with a net weight", () => {
    const byId = new Map(wb.weighments.map((w) => [w.id, w]));
    for (const t of data.trips) {
      const l = m.get(t.id)!;
      if (l.state !== "loaded") continue;
      const w = byId.get(l.ticketId!)!;
      expect(w.vehicleId).toBe(t.vehicleId);
      expect(l.netKg).toBe(w.netKg);
    }
  });
});
