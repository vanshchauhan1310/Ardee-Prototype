import type { Tone } from "@/components/common/stat-card";
import type { Trip } from "@/data/types";
import { WEIGHBRIDGE_SITES, type WeighmentView } from "@/data/weighbridge";

/*
 * Loaded / empty tag for a trip, from the weighbridge tickets (trips carry no
 * weight). See tripLoads() for the rules: loaded out after a loading ticket,
 * loaded in before an unloading ticket, empty otherwise at Units 1, 2 and 5.
 */

export type LoadState = "loaded" | "empty" | "unknown";

export interface TripLoad {
  state: LoadState;
  /** For a loaded trip: "out" left a hub after loading (dispatch), "in" arrived loaded to be unloaded (receipt). */
  leg?: "out" | "in";
  /** The ticket the tag comes from. */
  ticketId?: string;
  netKg?: number;
  material?: string;
  /** "Left Unit 2 after loading (ticket …)" etc. */
  basis: string;
}

export const LOAD_LABEL: Record<LoadState, string> = { loaded: "Loaded", empty: "Empty", unknown: "Not weighed" };
export const LOAD_TONE: Record<LoadState, Tone> = { loaded: "success", empty: "warning", unknown: "neutral" };

/** Loaded split by direction: loaded out (dispatch), loaded in (receipt), empty, not weighed. */
export type LoadKind = "out" | "in" | "empty" | "unknown";
export const KIND_LABEL: Record<LoadKind, string> = { out: "Loaded out", in: "Loaded in", empty: "Empty", unknown: "Not weighed" };
export const KIND_TONE: Record<LoadKind, Tone> = { out: "success", in: "info", empty: "warning", unknown: "neutral" };
export function loadKind(l: TripLoad): LoadKind {
  return l.state === "loaded" ? (l.leg ?? "out") : l.state;
}

const UNKNOWN: TripLoad = { state: "unknown", basis: "Neither end is at a unit with a weighbridge (Units 1, 2 and 5)." };

/** A loading ticket counts for the trip after it only if the truck left within this of the second weight… */
const LEAVE_WITHIN_MS = 4 * 60 * 60_000;
/** …and an unloading ticket for the trip before it only if the first weight came within this of arriving. */
const ARRIVE_WITHIN_MS = 60 * 60_000;

/**
 * Tags every trip. `site` turns a weighbridge site id into its name ("Unit 2")
 * and its hub's place label (what trips start from / end at).
 *
 * At a unit with a weighbridge (1, 2 and 5) every load crosses it, so:
 *   left the hub after a loading (outward) ticket       → Loaded out (dispatch)
 *   arrived at the hub, then an unloading (inward) ticket → Loaded in (receipt)
 *   any other trip leaving or reaching such a hub        → Empty
 * Trips with neither end at a weighbridge unit are "Not weighed", as is a trip
 * still on its way to one (it is weighed on arrival). What a trip left with
 * wins over what it arrived with. Cancelled trips never moved: Not weighed.
 */
export function tripLoads(
  trips: readonly Trip[],
  weighments: readonly WeighmentView[],
  site: (id: WeighmentView["siteId"]) => { name: string; hubLabel: string },
): Map<string, TripLoad> {
  const out = new Map<string, TripLoad>();
  const hubName = new Map<string, string>(WEIGHBRIDGE_SITES.map((id) => [site(id).hubLabel, site(id).name]));
  const byVehicle = new Map<string, Trip[]>();
  for (const t of trips) {
    if (t.status === "cancelled") continue;
    const list = byVehicle.get(t.vehicleId);
    if (list) list.push(t);
    else byVehicle.set(t.vehicleId, [t]);
  }
  const ticketsBy = new Map<string, WeighmentView[]>();
  for (const w of weighments) {
    if (!w.vehicleId) continue;
    const list = ticketsBy.get(w.vehicleId);
    if (list) list.push(w);
    else ticketsBy.set(w.vehicleId, [w]);
  }

  for (const [vehicleId, list] of byVehicle) {
    list.sort((a, b) => a.start - b.start);
    const tickets = ticketsBy.get(vehicleId) ?? [];
    list.forEach((t, i) => {
      const prevEnd = i > 0 ? list[i - 1].end : -Infinity;
      const nextStart = i + 1 < list.length ? list[i + 1].start : Infinity;
      const fromHub = hubName.get(t.from.label);
      const toHub = hubName.get(t.to.label);
      // Loaded out: a loading ticket at the hub it left from, after the trip before ended and finished before it left.
      const loading = fromHub
        ? tickets.find(
            (w) =>
              w.direction === "outward" &&
              w.second &&
              site(w.siteId).hubLabel === t.from.label &&
              w.first.time >= prevEnd &&
              w.second.time <= t.start &&
              t.start - w.second.time <= LEAVE_WITHIN_MS,
          )
        : undefined;
      if (loading) {
        const kg = loading.netKg !== undefined ? `, net ${loading.netKg.toLocaleString("en-IN")} kg` : "";
        out.set(t.id, {
          state: "loaded",
          leg: "out",
          ticketId: loading.id,
          netKg: loading.netKg,
          material: loading.material,
          basis: `Left ${fromHub} loaded with ${loading.material}${kg} (ticket ${loading.id}).`,
        });
        return;
      }
      // Loaded in: an unloading ticket at the hub it reached, soon after it arrived and before it left again.
      const unloading =
        toHub && t.status === "completed"
          ? tickets.find(
              (w) =>
                w.direction === "inward" &&
                site(w.siteId).hubLabel === t.to.label &&
                w.first.time >= t.end &&
                w.first.time - t.end <= ARRIVE_WITHIN_MS &&
                (w.second?.time ?? w.first.time) <= nextStart,
            )
          : undefined;
      if (unloading) {
        const kg = unloading.netKg !== undefined ? `, net ${unloading.netKg.toLocaleString("en-IN")} kg` : "";
        out.set(t.id, {
          state: "loaded",
          leg: "in",
          ticketId: unloading.id,
          netKg: unloading.netKg,
          material: unloading.material,
          basis: `Arrived loaded at ${toHub} with ${unloading.material}${kg} (ticket ${unloading.id}).`,
        });
        return;
      }
      if (fromHub) out.set(t.id, { state: "empty", basis: `Left ${fromHub} with no loading ticket: ran empty.` });
      else if (toHub && t.status === "completed") out.set(t.id, { state: "empty", basis: `Reached ${toHub} and wasn't unloaded: came back empty.` });
      else if (toHub) out.set(t.id, { state: "unknown", basis: `On its way to ${toHub}: weighed on arrival.` });
      else out.set(t.id, UNKNOWN);
    });
  }
  for (const t of trips) if (!out.has(t.id)) out.set(t.id, t.status === "cancelled" ? { state: "unknown", basis: "Cancelled: the truck didn't move." } : UNKNOWN);
  return out;
}
