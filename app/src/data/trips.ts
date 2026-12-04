import { SHIFT_HOURS } from "./attendance";
import { destinationsFor, hubPlace } from "./places";
import { chance, float, int, pick, rng, type Rng } from "./random";
import { DAY, MINUTE, atHour, dayKey, historyDayStarts } from "./time";
import type { AttendanceRecord, Place, Trip, Vehicle, VehicleCategory } from "./types";

/*
 * Trip schedule for the GPS-fitted Ardee vehicles over the 90 days: who drove
 * when, from where to where, how far. It is the single source for Trips,
 * utilisation, fuel consumption and the weighbridge (a fitted vehicle is only
 * weighed between its trips). GPS tracks and live positions are drawn along
 * these trips by the map code.
 *
 * Distance comes from where the trip goes (straight line × a road factor), and
 * the time from distance ÷ speed. A vehicle with a driver runs only while that
 * driver is on duty: from a little after check-in to check-out, never on the
 * driver's weekly off, leave or absent days. Each day ends back at the hub.
 */

interface Profile {
  /** Trips on a working day, [min, max]. */
  perDay: [number, number];
  speedKmh: [number, number];
}

const PROFILES: Record<VehicleCategory, Profile> = {
  Trailer: { perDay: [1, 3], speedKmh: [30, 40] },
  Truck: { perDay: [2, 4], speedKmh: [28, 38] },
  Tipper: { perDay: [3, 5], speedKmh: [20, 30] },
  DCM: { perDay: [2, 4], speedKmh: [26, 36] },
  Bolero: { perDay: [2, 5], speedKmh: [30, 45] },
  Pickup: { perDay: [3, 6], speedKmh: [26, 36] },
  Crane: { perDay: [0, 0], speedKmh: [0, 0] },
};

const DAY_START_H = 6;
const DAY_END_H = 21.5;
const OVERSPEED_SHARE = 0.03;
const CANCELLED_SHARE = 0.02;

/** Road distance between two places: straight line × a road factor (1.25–1.45), at least 2 km gate to gate. */
export function roadKm(r: Rng, from: Place, to: Place): number {
  const rad = Math.PI / 180;
  const dLat = (to.lat - from.lat) * rad;
  const dLng = (to.lng - from.lng) * rad;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(from.lat * rad) * Math.cos(to.lat * rad) * Math.sin(dLng / 2) ** 2;
  const straight = 2 * 6371 * Math.asin(Math.sqrt(a));
  return Math.round(Math.max(2, straight * float(r, 1.25, 1.45)) * 10) / 10;
}

/** Driving minutes for `km` at `speed`, at least 8. */
const driveMin = (km: number, speed: number) => Math.max(8, Math.round((km / speed) * 60));

function makeTrip(v: Vehicle, r: Rng, day: number, index: number, start: number, km: number, speed: number, from: Place, to: Place): Trip {
  const end = start + driveMin(km, speed) * MINUTE;
  const cancelled = chance(r, CANCELLED_SHARE);
  const overspeed = !cancelled && chance(r, OVERSPEED_SHARE);
  const maxSpeedKmh = overspeed ? int(r, 62, 78) : Math.min(58, Math.round(speed * float(r, 1.35, 1.7)));
  return {
    id: `T-${v.id}-${dayKey(day).replaceAll("-", "")}-${index}`,
    vehicleId: v.id,
    driverId: v.driverId,
    siteId: v.homeSiteId,
    start,
    end: cancelled ? start + 4 * MINUTE : end,
    from,
    to: cancelled ? from : to,
    km: cancelled ? 0 : km,
    maxSpeedKmh: cancelled ? 0 : maxSpeedKmh,
    status: cancelled ? "cancelled" : "completed",
  };
}

/**
 * When the vehicle can run on `day`. A pool vehicle (no driver) runs the long
 * day; otherwise only while its driver is on duty: check-in to check-out, or
 * the shift's hours for a missing punch or a punch still waiting to sync
 * (Unit 4). None when the driver is off, on leave, absent or yet to check in.
 */
function workWindow(v: Vehicle, day: number, rec: AttendanceRecord | undefined): [number, number] | null {
  if (!v.driverId) return [atHour(day, DAY_START_H), atHour(day, DAY_END_H)];
  if (!rec) return null;
  const sh = SHIFT_HOURS[rec.shift];
  if (rec.pendingSync && rec.checkIn === undefined) return [atHour(day, sh.start), atHour(day, sh.end)];
  if (rec.checkIn === undefined && rec.checkOut === undefined) return null;
  return [rec.checkIn ?? atHour(day, sh.start), rec.checkOut ?? atHour(day, sh.end)];
}

/** The driver is on duty at `t`: checked in (or the punch is waiting to sync) and not yet checked out. */
function onDuty(rec: AttendanceRecord | undefined, day: number, t: number): boolean {
  if (!rec) return false;
  const sh = SHIFT_HOURS[rec.shift];
  const from = rec.checkIn ?? (rec.pendingSync || rec.checkOut !== undefined ? atHour(day, sh.start) : undefined);
  if (from === undefined || t < from) return false;
  return rec.checkOut === undefined || t <= rec.checkOut;
}

function dayTrips(v: Vehicle, day: number, rec: AttendanceRecord | undefined): Trip[] {
  const r = rng(`ardee:trips:${v.id}:${dayKey(day)}`);
  const window = workWindow(v, day, rec);
  if (!window) return [];
  const p = PROFILES[v.category];
  const sunday = new Date(day).getDay() === 0;
  const n = sunday ? (chance(r, 0.35) ? 1 : 0) : int(r, p.perDay[0], p.perDay[1]);
  const home = hubPlace(v.homeSiteId);
  const places = destinationsFor(v.homeSiteId);
  const trips: Trip[] = [];
  // First trip after the pre-trip check and loading; never before 06:00.
  let t = Math.max(window[0] + int(r, 15, 45) * MINUTE, atHour(day, DAY_START_H));
  const lastEnd = Math.min(window[1] - 10 * MINUTE, atHour(day, DAY_END_H));
  let at = home;
  // Out to a destination, then back to the hub; a day never ends away from the hub.
  for (let i = 0; ; i++) {
    const returning = at.label !== home.label;
    if (!returning && i >= n) break;
    const to = returning ? home : pick(r, places);
    const km = roadKm(r, at, to);
    const speed = float(r, p.speedKmh[0], p.speedKmh[1]);
    // Time at the stop (loading, unloading, gate) before the next trip.
    const dwell = int(r, 20, 120);
    // Go out only if there's time to unload and come back before the driver's day ends.
    const need = driveMin(km, speed) + dwell + driveMin(km, p.speedKmh[0]);
    if (!returning && t + need * MINUTE > lastEnd) break;
    const trip = makeTrip(v, r, day, i + 1, t, km, speed, at, to);
    trips.push(trip);
    if (trip.status !== "cancelled") at = to;
    t = trip.end + dwell * MINUTE;
  }
  return trips;
}

/**
 * The day's trips when the vehicle stopped (or went offline) at `t`. A trip
 * running at `t` is moved earlier so it ends at `t`, whole: a completed trip
 * always reaches its destination with its full km. If it doesn't fit after
 * the trip before it, the vehicle never made it.
 */
function endBy(trips: readonly Trip[], t: number): Trip[] {
  const out: Trip[] = [];
  for (const trip of trips) {
    if (trip.end <= t) {
      out.push(trip);
      continue;
    }
    if (trip.start < t) {
      const start = t - (trip.end - trip.start);
      const prev = out[out.length - 1];
      if (prev && start >= prev.end + 10 * MINUTE) out.push({ ...trip, start, end: t });
    }
    break;
  }
  return out;
}

/** Make today match the vehicle's live status at `now`. */
function fitToday(v: Vehicle, trips: Trip[], now: number, day: number, rec: AttendanceRecord | undefined): Trip[] {
  const r = rng(`ardee:trips:today:${v.id}:${dayKey(day)}`);
  if (v.status === "offline") {
    const cutoff = now - (v.offlineForMin ?? 60) * MINUTE;
    return endBy(trips, cutoff);
  }
  if (v.status === "moving") {
    const kept = trips.filter((t) => t.end < now - 10 * MINUTE);
    const last = kept[kept.length - 1];
    const home = hubPlace(v.homeSiteId);
    const from = last && last.status !== "cancelled" ? last.to : home;
    const to = from.label === home.label ? pick(r, destinationsFor(v.homeSiteId)) : home;
    const p = PROFILES[v.category];
    const speed = float(r, p.speedKmh[0], p.speedKmh[1]);
    const km = roadKm(r, from, to);
    const durMin = Math.max(20, driveMin(km, speed));
    // Somewhere along the way, and started at least 10 minutes after the last trip ended.
    let elapsedMin = Math.round(durMin * float(r, 0.15, 0.85));
    if (last) elapsedMin = Math.max(2, Math.min(elapsedMin, Math.floor((now - last.end) / MINUTE) - 10));
    const start = now - elapsedMin * MINUTE;
    kept.push({
      id: `T-${v.id}-${dayKey(day).replaceAll("-", "")}-${kept.length + 1}`,
      vehicleId: v.id,
      // The live status says it's moving; its driver is on it only while on duty.
      driverId: v.driverId && onDuty(rec, day, start) && onDuty(rec, day, now) ? v.driverId : undefined,
      siteId: v.homeSiteId,
      start,
      end: start + durMin * MINUTE,
      from,
      to,
      km,
      maxSpeedKmh: Math.min(58, Math.round(speed * float(r, 1.35, 1.7))),
      status: "in_progress",
    });
    return kept;
  }
  // Stopped or idle: not driving right now.
  const stopAt = now - int(r, 5, 40) * MINUTE;
  return endBy(trips, stopAt);
}

export function buildTrips(vehicles: readonly Vehicle[], attendance: readonly AttendanceRecord[], now: Date): Trip[] {
  const nowMs = now.getTime();
  const days = historyDayStarts(now);
  const today = days[days.length - 1];
  const byPersonDay = new Map<string, AttendanceRecord>();
  for (const a of attendance) byPersonDay.set(`${a.personId}|${a.dayStart}`, a);
  const out: Trip[] = [];
  for (const v of vehicles) {
    if (v.ownership !== "ardee" || v.fitment !== "fitted") continue;
    const cutoff = v.status === "offline" ? nowMs - (v.offlineForMin ?? 60) * MINUTE : Infinity;
    for (const day of days) {
      const rec = v.driverId ? byPersonDay.get(`${v.driverId}|${day}`) : undefined;
      let trips = dayTrips(v, day, rec);
      if (day === today) trips = fitToday(v, trips, nowMs, day, rec);
      else if (cutoff < day + DAY) trips = endBy(trips, cutoff);
      for (const t of trips) if (t.start <= nowMs) out.push(t);
    }
  }
  return out.sort((a, b) => a.start - b.start);
}

/** Distance covered so far: the whole trip once done, a share of it while in progress. */
export function kmSoFar(t: Trip, now: number): number {
  if (t.status !== "in_progress") return t.km;
  const share = Math.min(1, Math.max(0, (now - t.start) / (t.end - t.start)));
  return Math.round(t.km * share * 10) / 10;
}

/** Driving minutes of a trip that fall inside [from, to]. */
export function minutesWithin(t: Trip, from: number, to: number, now: number): number {
  const end = t.status === "in_progress" ? Math.min(t.end, now) : t.end;
  return Math.max(0, Math.min(end, to) - Math.max(t.start, from)) / MINUTE;
}
