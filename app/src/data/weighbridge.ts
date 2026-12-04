import type { Thresholds } from "@/config/thresholds";
import { SITES, type SiteId } from "@/config/sites";
import { anprCameraId } from "./master";
import { hubPlace } from "./places";
import { isOneCharMisread, misread, normalizePlate, suggestPlate } from "./plates";
import { chance, float, int, pick, rng, shuffle, type Rng } from "./random";
import { DAY, HOUR, MINUTE, atHour, dayKey, historyDayStarts, todayEventWindow } from "./time";
import type { AnprDetection, PlateClass, Trip, Vehicle, VehicleCategory, Weighment } from "./types";

/*
 * ANPR detections and weighments at the three weighbridges (Units 1, 2, 5).
 * The doc's "Weighbridge transactions today: 42" is 14 + 20 + 8.
 *
 * Stored: what the camera read and what the indicator weighed. Derived (with
 * the thresholds and the current vehicle list): which vehicle a plate is,
 * its class, the detection ↔ weighment links, tare/gross/net and exceptions.
 * So a plate correction or a new vendor tag updates everything.
 */

export const WEIGHBRIDGE_SITES = ["unit-2", "unit-1", "unit-5"] as const satisfies readonly SiteId[];
export type WeighbridgeSite = (typeof WEIGHBRIDGE_SITES)[number];

const TARGETS: Record<WeighbridgeSite, { today: number; range: [number, number] }> = {
  "unit-2": { today: 20, range: [16, 22] },
  "unit-1": { today: 14, range: [10, 16] },
  "unit-5": { today: 8, range: [6, 10] },
};

export const MATERIALS = {
  outward: ["Fabricated steel structure", "Steel girders", "Pipe spools", "Fabricated columns", "Scrap"],
  inward: ["MS plates", "Structural sections", "TMT bars", "Welding consumables", "HR coils"],
} as const;

const WEIGHABLE: readonly VehicleCategory[] = ["Truck", "Trailer", "Tipper", "DCM", "Pickup"];
/** Time a vendor truck needs between two weighbridges (or two visits). */
const TRAVEL_MS = 45 * MINUTE;
/**
 * Kept off today's generated weighments, so in the live demo they always
 * start with a first weight (plan section 6: TS 12 UE 0199, then TS 09 UC 5336).
 */
export const LIVE_DEMO_PLATES: ReadonlySet<string> = new Set(["TS12UE0199", "TS09UC5336"]);

const GENERIC: Record<string, { tareKg: number; capacityKg: number }> = {
  Truck: { tareKg: 9_300, capacityKg: 16_500 },
  Tipper: { tareKg: 11_500, capacityKg: 16_000 },
  Trailer: { tareKg: 14_400, capacityKg: 30_000 },
};

export interface WeighbridgeData {
  detections: AnprDetection[];
  weighments: Weighment[];
  /** Plates of outside (per-trip) trucks not in the vehicle list, per site. */
  unregisteredPool: Record<WeighbridgeSite, string[]>;
}

export function siteCode(siteId: SiteId): string {
  return siteId.replace("unit-", "U");
}

export function ticketId(siteId: SiteId, t: number, seq: number): string {
  const d = new Date(t);
  const ddmmyy = `${String(d.getDate()).padStart(2, "0")}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getFullYear()).slice(2)}`;
  return `${siteCode(siteId)}-${ddmmyy}-${String(seq).padStart(3, "0")}`;
}

function randomPlate(r: Rng, siteId: SiteId): string {
  const region = SITES.find((s) => s.id === siteId)?.region;
  const L = () => String.fromCharCode(65 + int(r, 0, 25));
  const D4 = () => String(int(r, 1, 9999)).padStart(4, "0");
  if (chance(r, 0.12)) return `${pick(r, ["KA01", "MH12", "MH43", "TN28", "OD02", "CG04"])}${pick(r, ["A", "B", "C", "D", "E", "G", "H", "K", "M", "N", "P", "T"])}${L()}${D4()}`;
  if (region === "Visakhapatnam") return `AP${pick(r, ["31", "35", "39", "40"])}T${L()}${D4()}`;
  return `TS${pick(r, ["07", "08", "09", "13", "15", "16", "28", "36"])}U${L()}${D4()}`;
}

function buildPools(vehicles: readonly Vehicle[]): Record<WeighbridgeSite, string[]> {
  const known = new Set(vehicles.map((v) => v.id));
  const pools = {} as Record<WeighbridgeSite, string[]>;
  const taken = new Set<string>();
  for (const s of WEIGHBRIDGE_SITES) {
    const r = rng(`ardee:wb:pool:${s}`);
    const pool: string[] = [];
    while (pool.length < 30) {
      const p = randomPlate(r, s);
      // Unique across sites, and far from the fleet, so a pool plate never reads as "Shayad <fleet vehicle>".
      if (known.has(p) || taken.has(p) || [...known].some((k) => isOneCharMisread(p, k))) continue;
      pool.push(p);
      taken.add(p);
    }
    pools[s] = pool;
  }
  return pools;
}

interface Visit {
  plate: string;
  vehicle?: Vehicle;
  first: number;
  second?: number;
  /** Ardee's own trucks: set by where in the stop they're weighed. Others: random. */
  outward?: boolean;
}

/**
 * Times the truck is parked at its hub (`hubLabel`), where the weighbridge is.
 * A gap counts only if the trip before it ended at the hub (or the day starts
 * there) and the trip after it leaves from the hub: a truck parked at a
 * customer or another unit can't be on this weighbridge.
 */
function parkedGaps(allTrips: readonly Trip[], day: number, until: number, hubLabel: string): [number, number, boolean, boolean][] {
  // A cancelled trip never left: the truck stays parked through it.
  const trips = allTrips.filter((t) => t.status !== "cancelled");
  // [from, to, a trip arrived at the start of the gap, a trip leaves at the end of it]
  const gaps: [number, number, boolean, boolean][] = [];
  let arrived = false;
  // From 05:00: the first dispatch of the day is loaded before the 06:00 shift starts.
  let t = atHour(day, 5);
  // A truck that doesn't move that day isn't loaded or unloaded either.
  if (!trips.length) return gaps;
  let atHub = trips[0].from.label === hubLabel;
  const end = Math.min(atHour(day, 21), until);
  for (const trip of trips) {
    if (trip.start > t && atHub && trip.from.label === hubLabel) gaps.push([t, Math.min(trip.start - 10 * MINUTE, end), arrived, trip.start - 10 * MINUTE <= end]);
    t = Math.max(t, trip.end + 10 * MINUTE);
    atHub = trip.to.label === hubLabel;
    arrived = atHub;
  }
  if (t < end && atHub) gaps.push([t, end, arrived, false]);
  // Long enough to load or unload, or (today) a truck that is parked at the hub right now.
  return gaps.filter(([a, b]) => b - a >= 30 * MINUTE || (b === until && b - a >= 15 * MINUTE));
}

export function buildWeighbridge(vehicles: readonly Vehicle[], trips: readonly Trip[], now: Date): WeighbridgeData {
  const nowMs = now.getTime();
  const days = historyDayStarts(now);
  const today = days[days.length - 1];
  const window = todayEventWindow(now);
  const pools = buildPools(vehicles);
  const tripsBy = new Map<string, Trip[]>();
  for (const t of trips) {
    const list = tripsBy.get(t.vehicleId);
    if (list) list.push(t);
    else tripsBy.set(t.vehicleId, [t]);
  }
  const detections: AnprDetection[] = [];
  const weighments: Weighment[] = [];
  let forcedOpen = false;

  for (const day of days) {
    const isToday = day === today;
    const until = isToday ? window.to : day + DAY;
    // Vendor trucks serve every weighbridge in their region; this keeps each one in one place at a time.
    const busy = new Map<string, [number, number][]>();
    const isFree = (plate: string, from: number, to: number) =>
      (busy.get(plate) ?? []).every(([a, b]) => to + TRAVEL_MS <= a || from >= b + TRAVEL_MS);
    const book = (plate: string, from: number, to: number) => busy.set(plate, [...(busy.get(plate) ?? []), [from, to]]);
    for (const siteId of WEIGHBRIDGE_SITES) {
      const key = dayKey(day);
      const r = rng(`ardee:wb:${siteId}:${key}`);
      const sunday = new Date(day).getDay() === 0;
      const tg = TARGETS[siteId];
      const target = isToday ? tg.today : Math.round(int(r, tg.range[0], tg.range[1]) * (sunday ? 0.4 : 1));
      const visits: Visit[] = [];
      const dayFrom = isToday ? window.from : atHour(day, 7);
      const dayTo = isToday ? window.to - 3 * MINUTE : atHour(day, 19.5);
      const randomTime = () => (isToday ? dayFrom + r() * (dayTo - dayFrom) : atHour(day, float(r, 7, 19.5)));

      // Unregistered outside trucks are a small share (plan: ~10%); the fleet and the vendors do the rest.
      const unregisteredSlots = Math.max(1, Math.round(target * 0.12));
      const registeredTarget = target - unregisteredSlots;

      // Ardee's own vehicles: only while parked between their trips, possibly more than once a day.
      const reserved = (v: Vehicle) => isToday && LIVE_DEMO_PLATES.has(v.id);
      const own = shuffle(r, vehicles.filter((v) => v.ownership === "ardee" && v.fitment === "fitted" && v.homeSiteId === siteId && WEIGHABLE.includes(v.category) && !reserved(v)));
      // Every stop of every truck, shuffled: taking them truck by truck in time order would fill the
      // day's share with morning stops (always loading), and leave no unloading.
      const stops = shuffle(
        r,
        own.flatMap((v) => {
          const dayTrips = (tripsBy.get(v.id) ?? []).filter((t) => t.start >= day && t.start < day + DAY);
          return parkedGaps(dayTrips, day, until, hubPlace(siteId).label)
            .filter(([x]) => x >= dayFrom - 2 * HOUR)
            .map((g) => ({ v, g }));
        }),
      );
      {
        for (const {
          v,
          g: [a, b, arrived, leaves],
        } of stops) {
          if (visits.length >= Math.round(target * 0.7)) break;
          // Today every hub stop is weighed: the short window needs them to keep outside trucks few.
          if (!isToday && !chance(r, 0.9)) continue;
          // The weighing matches the stop. Loading (outward) just before the truck leaves: the next
          // trip is a dispatch. Unloading (inward) just after it arrives: the trip in was a receipt.
          // A plant dispatches more than it receives; the rest of the trips run empty.
          // Today (a short window) every departure is loaded, to keep outside trucks a small share.
          const wantOut = leaves && (isToday || chance(r, 0.65));
          const wantIn = arrived && chance(r, 0.5);
          let busyUntil = a;
          if (wantIn) {
            const first = a + int(r, 5, 12) * MINUTE;
            if (isToday && b === until && first <= until) {
              // Parked at the hub now: being unloaded (the second weight may still be to come).
              visits.push({ plate: v.id, vehicle: v, first, second: first + int(r, 20, 60) * MINUTE, outward: false });
              continue;
            }
            const room = (b - first) / MINUTE - (wantOut ? 35 : 10);
            if (room >= 15) {
              const second = first + int(r, 15, Math.min(wantOut ? 60 : 120, room)) * MINUTE;
              visits.push({ plate: v.id, vehicle: v, first, second, outward: false });
              busyUntil = second;
            }
          }
          if (wantOut) {
            const second = b - int(r, 5, 20) * MINUTE;
            const room = (second - busyUntil) / MINUTE - 5;
            if (room < 15) continue;
            const dur = int(r, 15, Math.min(90, room)) * MINUTE;
            visits.push({ plate: v.id, vehicle: v, first: second - dur, second, outward: true });
          }
        }
      }

      // Registered vendor trucks from this region, one round trip after another until the slots are filled.
      const region = SITES.find((s) => s.id === siteId)?.region;
      const vendorsHere = shuffle(
        r,
        vehicles.filter((x) => x.ownership === "vendor" && WEIGHABLE.includes(x.category) && SITES.find((s) => s.id === x.homeSiteId)?.region === region && !reserved(x)),
      );
      for (let round = 0; round < 12 && visits.length < registeredTarget; round++) {
        for (const v of vendorsHere) {
          if (visits.length >= registeredTarget) break;
          if (round === 0 && !chance(r, 0.85)) continue;
          const dur = (isToday ? int(r, 20, 90) : int(r, 30, 150)) * MINUTE;
          // The earliest free moment for this truck, then a little later at random.
          let first = dayFrom + int(r, 0, 40) * MINUTE;
          for (const [, b] of [...(busy.get(v.id) ?? [])].sort((x, y) => x[0] - y[0])) if (!isFree(v.id, first, first + dur)) first = Math.max(first, b + TRAVEL_MS);
          first += r() * Math.min(60 * MINUTE, Math.max(0, dayTo - first));
          if (first > dayTo || !isFree(v.id, first, first + dur)) continue;
          visits.push({ plate: v.id, vehicle: v, first, second: first + dur });
          book(v.id, first, first + dur);
        }
      }

      // Outside trucks that aren't registered fill the rest.
      const pool = shuffle(r, pools[siteId]);
      while (visits.length < target && pool.length > 0) {
        const first = randomTime();
        visits.push({ plate: pool.pop()!, first, second: first + int(r, 30, 150) * MINUTE });
      }
      const dayVisits = visits.slice(0, target).sort((a, b) => a.first - b.first);

      // Exactly one weighment in the history never got its second weight (open too long): yesterday, Unit 1.
      if (!forcedOpen && day === today - DAY && siteId === "unit-1") {
        const v = dayVisits.find((x) => x.vehicle?.ownership === "vendor") ?? dayVisits[0];
        if (v) {
          v.second = undefined;
          forcedOpen = true;
        }
      }

      dayVisits.forEach((visit, i) => {
        const id = ticketId(siteId, day, i + 1);
        const second = visit.second !== undefined && visit.second <= nowMs ? visit.second : undefined;
        const wr = rng(`ardee:wb:w:${id}`);
        const coin = chance(wr, 0.7);
        const outward = visit.outward ?? coin;
        const cat = visit.vehicle?.category ?? pick(wr, ["Truck", "Truck", "Tipper", "Trailer"]);
        const spec = visit.vehicle ?? { tareKg: GENERIC[cat].tareKg * float(wr, 0.96, 1.04), capacityKg: GENERIC[cat].capacityKg };
        const tare = spec.tareKg * (chance(wr, 0.015) ? float(wr, 1.06, 1.1) : 1 + float(wr, -0.02, 0.02));
        const overload = outward && spec.capacityKg > 0 && chance(wr, 0.015);
        const load = spec.capacityKg * (overload ? float(wr, 1.05, 1.18) : float(wr, 0.45, 0.95));
        const kg = (x: number) => Math.round(x / 10) * 10;
        const [w1, w2] = outward ? [tare, tare + load] : [tare + load, tare];
        weighments.push({
          id,
          siteId,
          plate: visit.plate,
          direction: outward ? "outward" : "inward",
          first: { time: visit.first, kg: kg(w1) },
          second: second !== undefined ? { time: second, kg: kg(w2) } : undefined,
          material: pick(wr, outward ? MATERIALS.outward : MATERIALS.inward),
          detectionIds: [],
        });
        for (const [pass, t] of [["1", visit.first], ["2", second]] as const) {
          if (t === undefined) continue;
          const det = makeDetection(wr, `D-${id}-${pass}`, siteId, t - int(wr, 1, 3) * MINUTE, visit.plate, isToday);
          if (det) detections.push(det);
        }
      });

      // A car or pickup that drives past the camera without weighing.
      const passer = vehicles.find((v) => v.ownership === "ardee" && v.homeSiteId === siteId && (v.category === "Bolero" || v.category === "Pickup"));
      if (passer && chance(r, 0.6)) {
        const t = randomTime();
        if (t <= nowMs) detections.push({ id: `D-${siteCode(siteId)}-${key}-gate`, siteId, cameraId: anprCameraId(siteId), time: t, plateRead: passer.id, confidence: round2(float(r, 0.88, 0.98)) });
      }
    }
  }
  return {
    detections: detections.sort((a, b) => b.time - a.time),
    weighments: weighments.sort((a, b) => b.first.time - a.first.time),
    unregisteredPool: pools,
  };
}

function round2(x: number): number {
  return Math.round(x * 100) / 100;
}

function makeDetection(r: Rng, id: string, siteId: SiteId, time: number, plate: string, isToday: boolean): AnprDetection | undefined {
  const roll = r();
  const base = { id, siteId, cameraId: anprCameraId(siteId), time };
  if (roll < 0.015) return undefined; // the camera missed it
  if (roll < 0.055) {
    const fixed = chance(r, isToday ? 0.5 : 0.8);
    return { ...base, plateRead: "", confidence: round2(float(r, 0.2, 0.45)), correctedPlate: fixed ? plate : undefined };
  }
  if (roll < 0.085) {
    const fixed = chance(r, isToday ? 0.4 : 0.7);
    return { ...base, plateRead: misread(plate, (n) => int(r, 0, n - 1)), confidence: round2(float(r, 0.62, 0.8)), correctedPlate: fixed ? plate : undefined };
  }
  return { ...base, plateRead: plate, confidence: round2(float(r, 0.86, 0.99)) };
}

// ------------------------------------------------------------- derived --

export type DetectionStatus = "recognised" | "failed" | "corrected";
export type WeighmentException = "overload" | "tare_mismatch" | "open_too_long" | "no_anpr" | "unregistered";

export interface DetectionView extends AnprDetection {
  /** Plate in force: the correction, else what was read ("" if unread). */
  plate: string;
  cls: PlateClass | "unread";
  vehicleId?: string;
  status: DetectionStatus;
  linkedWeighmentId?: string;
  /** A fleet plate this read is probably meant to be ("Shayad …"). */
  suggestion?: string;
}

export interface WeighmentView extends Weighment {
  cls: PlateClass;
  vehicleId?: string;
  vendorId?: string;
  tareKg?: number;
  grossKg?: number;
  netKg?: number;
  status: "in_progress" | "completed";
  exceptions: WeighmentException[];
  linkedDetectionIds: string[];
}

export interface WeighbridgeView {
  detections: DetectionView[];
  weighments: WeighmentView[];
}

export function classify(plate: string, vehiclesById: ReadonlyMap<string, Vehicle>, visitors: ReadonlySet<string>): { cls: PlateClass; vehicle?: Vehicle } {
  const v = vehiclesById.get(plate);
  if (v) return { cls: v.ownership === "ardee" ? "ardee" : "vendor", vehicle: v };
  if (visitors.has(plate)) return { cls: "visitor" };
  return { cls: "unregistered" };
}

export function deriveWeighbridge(
  detections: readonly AnprDetection[],
  weighments: readonly Weighment[],
  vehicles: readonly Vehicle[],
  visitors: ReadonlySet<string>,
  th: Thresholds,
  now: number,
): WeighbridgeView {
  const byId = new Map(vehicles.map((v) => [v.id, v]));
  const known = [...byId.keys()];
  const windowMs = th.anprLinkWindowMin * MINUTE;

  // Index weighments by site + plate for linking.
  const index = new Map<string, Weighment[]>();
  for (const w of weighments) {
    const k = `${w.siteId}|${w.plate}`;
    const list = index.get(k);
    if (list) list.push(w);
    else index.set(k, [w]);
  }
  const linksByWeighment = new Map<string, string[]>();

  const dets: DetectionView[] = detections.map((d) => {
    const plate = d.correctedPlate ? normalizePlate(d.correctedPlate) : d.plateRead;
    const status: DetectionStatus = d.correctedPlate ? "corrected" : d.plateRead === "" ? "failed" : "recognised";
    let linked: string | undefined;
    if (plate) {
      for (const w of index.get(`${d.siteId}|${plate}`) ?? []) {
        const near = (t?: number) => t !== undefined && Math.abs(d.time - t) <= windowMs;
        if (near(w.first.time) || near(w.second?.time)) {
          linked = w.id;
          break;
        }
      }
    }
    if (linked) {
      const list = linksByWeighment.get(linked);
      if (list) list.push(d.id);
      else linksByWeighment.set(linked, [d.id]);
    }
    if (!plate) return { ...d, plate, cls: "unread", status, linkedWeighmentId: linked };
    const { cls, vehicle } = classify(plate, byId, visitors);
    const suggestion = cls === "unregistered" && !d.correctedPlate ? suggestPlate(plate, known) : undefined;
    return { ...d, plate, cls, vehicleId: vehicle?.id, status, linkedWeighmentId: linked, suggestion };
  });

  const ws: WeighmentView[] = weighments.map((w) => {
    const { cls, vehicle } = classify(w.plate, byId, visitors);
    const linkedDetectionIds = linksByWeighment.get(w.id) ?? [];
    const exceptions: WeighmentException[] = [];
    let tareKg: number | undefined;
    let grossKg: number | undefined;
    let netKg: number | undefined;
    if (w.second) {
      tareKg = Math.min(w.first.kg, w.second.kg);
      grossKg = Math.max(w.first.kg, w.second.kg);
      netKg = grossKg - tareKg;
      if (vehicle && vehicle.capacityKg > 0 && netKg > vehicle.capacityKg) exceptions.push("overload");
    }
    // The first weight of an outward trip, or the second of an inward one, is the tare.
    const tareNow = w.direction === "outward" ? w.first.kg : w.second?.kg;
    if (vehicle && tareNow !== undefined && Math.abs(tareNow - vehicle.tareKg) / vehicle.tareKg > th.tareTolerancePct / 100) exceptions.push("tare_mismatch");
    if (!w.second && now - w.first.time > th.openWeighmentHours * HOUR) exceptions.push("open_too_long");
    if (linkedDetectionIds.length === 0) exceptions.push("no_anpr");
    if (cls === "unregistered") exceptions.push("unregistered");
    return {
      ...w,
      cls,
      vehicleId: vehicle?.id,
      vendorId: vehicle?.vendorId,
      tareKg,
      grossKg,
      netKg,
      status: w.second ? "completed" : "in_progress",
      exceptions,
      linkedDetectionIds,
    };
  });
  return { detections: dets, weighments: ws };
}

export const CLASS_LABEL: Record<PlateClass | "unread", string> = {
  ardee: "Ardee-owned",
  vendor: "Vendor",
  visitor: "Visitor",
  unregistered: "Unregistered",
  unread: "Plate not read",
};

export const EXCEPTION_LABEL: Record<WeighmentException, string> = {
  overload: "Overload",
  tare_mismatch: "Tare mismatch",
  open_too_long: "Open too long",
  no_anpr: "No ANPR match",
  unregistered: "Unregistered vehicle",
};
