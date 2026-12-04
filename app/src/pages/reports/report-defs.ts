import { startOfDay } from "date-fns";
import { SITES, getSite, type SiteFilter } from "@/config/sites";
import type { Thresholds } from "@/config/thresholds";
import { SHIFT_HOURS } from "@/data/attendance";
import { deviceLastSync, recordExceptions } from "@/pages/attendance/attendance-meta";
import { formatPlate } from "@/data/plates";
import { kmSoFar, minutesWithin } from "@/data/trips";
import type { AttendanceRecord, AttendanceStatus, Device, FuelDay, FuelEvent, Person, Trip, Vehicle, Vendor } from "@/data/types";
import { CLASS_LABEL, EXCEPTION_LABEL, type WeighbridgeView, type WeighmentView } from "@/data/weighbridge";
import type { DateRange } from "@/lib/date-range";
import { fmtDate, fmtDateTime, fmtTime, pct } from "@/lib/format";
import type { RoleId } from "@/config/roles";
import type { InventoryView, StockBook } from "@/store/inventory";
import type { SignalRow } from "@/store/selectors";

/*
 * The nine reports of requirements 5.10. Each one is a row builder plus
 * columns; the preview table and the CSV use the same columns, so what you
 * see is what you export.
 */

export interface ReportCtx {
  range: DateRange;
  site: SiteFilter;
  now: number;
  /** When the sample data was generated: an offline device stopped syncing at a fixed time before it. */
  generatedAt: number;
  vehicles: readonly Vehicle[];
  people: readonly Person[];
  devices: readonly Device[];
  trips: readonly Trip[];
  attendance: readonly AttendanceRecord[];
  fuelEvents: readonly FuelEvent[];
  fuelDays: readonly FuelDay[];
  signals: readonly SignalRow[];
  wb: WeighbridgeView;
  vendors: readonly Vendor[];
  th: Thresholds;
  /** Fuel stores and Workshop Stores (for the stock reports). */
  inventory?: InventoryView;
  /** Inventory (operations), for the stock reports. */
  opsInventory?: StockBook;
}

export interface ReportColumn<T> {
  header: string;
  value: (row: T) => string | number | undefined;
  numeric?: boolean;
}

export interface ReportDef<T> {
  id: string;
  title: string;
  /** The doc's "key output". */
  description: string;
  /** Shows the state now, not a period. */
  asOfNow?: boolean;
  rows: (ctx: ReportCtx) => T[];
  columns: ReportColumn<T>[];
  summary?: (rows: T[], ctx: ReportCtx) => { label: string; value: string | number }[];
  /** Only for roles that can open the page it reports on (default: everyone who opens Reports). */
  visible?: (role: RoleId) => boolean;
}

// Rows of different reports have different shapes; the list only needs the common surface.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyReport = ReportDef<any>;

const inSite = (siteId: string, f: SiteFilter) => f === "all" || f === siteId;
const inRange = (t: number, r: DateRange) => t >= r.from.getTime() && t <= r.to.getTime();
const r1 = (x: number) => Math.round(x * 10) / 10;
const sum = <T,>(xs: readonly T[], f: (x: T) => number) => xs.reduce((s, x) => s + f(x), 0);

export const ATTENDANCE_LABEL: Record<AttendanceStatus, string> = {
  present: "Present",
  checked_in: "Checked in",
  checked_out: "Checked out",
  yet_to_check_in: "Yet to check in",
  missed_check_in: "Missed check-in",
  missed_check_out: "Missed check-out",
  absent: "Absent",
  leave: "Leave",
  weekly_off: "Weekly off",
};

const personName = (ctx: ReportCtx) => {
  const m = new Map(ctx.people.map((p) => [p.id, p.name]));
  return (id?: string) => (id ? (m.get(id) ?? id) : "");
};

// ------------------------------------------------------------------ 1
interface FleetRow {
  site: string;
  total: number;
  ardee: number;
  vendor: number;
  fitted: number;
  noGps: number;
  online: number;
  offline: number;
  moving: number;
  stopped: number;
}

const fleetStatus: ReportDef<FleetRow> = {
  id: "fleet-status",
  title: "Fleet Status",
  description: "Vehicle totals, device fitment, online/offline and moving/stopped by site.",
  asOfNow: true,
  rows: (ctx) => {
    const row = (label: string, vs: readonly Vehicle[]): FleetRow => ({
      site: label,
      total: vs.length,
      ardee: vs.filter((v) => v.ownership === "ardee").length,
      vendor: vs.filter((v) => v.ownership === "vendor").length,
      fitted: vs.filter((v) => v.fitment === "fitted").length,
      noGps: vs.filter((v) => v.fitment !== "fitted").length,
      online: vs.filter((v) => v.fitment === "fitted" && v.status !== "offline").length,
      offline: vs.filter((v) => v.status === "offline").length,
      moving: vs.filter((v) => v.status === "moving").length,
      stopped: vs.filter((v) => v.status === "stopped" || v.status === "idle").length,
    });
    const sites = SITES.filter((s) => inSite(s.id, ctx.site));
    const rows = sites.map((s) => row(`${s.name} · ${s.location}`, ctx.vehicles.filter((v) => v.homeSiteId === s.id)));
    if (sites.length > 1) rows.push(row("All sites", ctx.vehicles));
    return rows;
  },
  columns: [
    { header: "Site", value: (r) => r.site },
    { header: "Vehicles", value: (r) => r.total, numeric: true },
    { header: "Ardee-owned", value: (r) => r.ardee, numeric: true },
    { header: "Vendor", value: (r) => r.vendor, numeric: true },
    { header: "GPS fitted", value: (r) => r.fitted, numeric: true },
    { header: "No GPS", value: (r) => r.noGps, numeric: true },
    { header: "Online", value: (r) => r.online, numeric: true },
    { header: "Offline", value: (r) => r.offline, numeric: true },
    { header: "Moving", value: (r) => r.moving, numeric: true },
    { header: "Stopped / idle", value: (r) => r.stopped, numeric: true },
  ],
};

// ------------------------------------------------------------------ 2
interface UtilRow {
  v: Vehicle;
  driver: string;
  trips: number;
  km: number;
  hours: number;
  days: number;
}

const utilisation: ReportDef<UtilRow> = {
  id: "vehicle-utilisation",
  title: "Vehicle Utilisation",
  description: "Trips, kilometres and operating time by vehicle for the date range.",
  rows: (ctx) => {
    const from = ctx.range.from.getTime();
    const to = ctx.range.to.getTime();
    const name = personName(ctx);
    return ctx.vehicles
      .filter((v) => v.fitment === "fitted" && inSite(v.homeSiteId, ctx.site))
      .map((v) => {
        const ts = ctx.trips.filter((t) => t.vehicleId === v.id && inRange(t.start, ctx.range) && t.status !== "cancelled");
        return {
          v,
          driver: name(v.driverId),
          trips: ts.length,
          km: r1(sum(ts, (t) => kmSoFar(t, ctx.now))),
          hours: r1(sum(ts, (t) => minutesWithin(t, from, to, ctx.now)) / 60),
          days: new Set(ts.map((t) => startOfDay(t.start).getTime())).size,
        };
      })
      .sort((a, b) => b.km - a.km);
  },
  columns: [
    { header: "Vehicle", value: (r) => formatPlate(r.v.id) },
    { header: "Type", value: (r) => r.v.category },
    { header: "Site", value: (r) => getSite(r.v.homeSiteId).name },
    { header: "Driver", value: (r) => r.driver },
    { header: "Trips", value: (r) => r.trips, numeric: true },
    { header: "Distance (km)", value: (r) => r.km, numeric: true },
    { header: "Driving hours", value: (r) => r.hours, numeric: true },
    { header: "Avg km / trip", value: (r) => (r.trips ? r1(r.km / r.trips) : 0), numeric: true },
    { header: "Days active", value: (r) => r.days, numeric: true },
  ],
  summary: (rows) => [
    { label: "Trips", value: sum(rows, (r) => r.trips).toLocaleString("en-IN") },
    { label: "Distance", value: `${Math.round(sum(rows, (r) => r.km)).toLocaleString("en-IN")} km` },
    { label: "Driving hours", value: Math.round(sum(rows, (r) => r.hours)).toLocaleString("en-IN") },
  ],
};

// ------------------------------------------------------------------ 3
const tripDetails: ReportDef<Trip & { driver: string; kmNow: number }> = {
  id: "trip-details",
  title: "Trip Details",
  description: "Trip-wise route, distance, duration, driver and status.",
  rows: (ctx) => {
    const name = personName(ctx);
    return ctx.trips
      .filter((t) => inSite(t.siteId, ctx.site) && inRange(t.start, ctx.range))
      .map((t) => ({ ...t, driver: name(t.driverId), kmNow: kmSoFar(t, ctx.now) }))
      .sort((a, b) => b.start - a.start);
  },
  columns: [
    { header: "Trip ID", value: (t) => t.id },
    { header: "Vehicle", value: (t) => formatPlate(t.vehicleId) },
    { header: "Driver", value: (t) => t.driver },
    { header: "Start", value: (t) => fmtDateTime(t.start) },
    { header: "End", value: (t) => (t.status === "in_progress" ? "on the way" : fmtDateTime(t.end)) },
    { header: "From", value: (t) => t.from.label },
    { header: "To", value: (t) => t.to.label },
    { header: "Distance (km)", value: (t) => t.kmNow, numeric: true },
    { header: "Duration (min)", value: (t) => Math.round(((t.status === "in_progress" ? Date.now() : t.end) - t.start) / 60_000), numeric: true },
    { header: "Max speed (km/h)", value: (t) => t.maxSpeedKmh, numeric: true },
    { header: "Status", value: (t) => (t.status === "in_progress" ? "In progress" : t.status === "cancelled" ? "Cancelled" : "Completed") },
  ],
  summary: (rows) => [
    { label: "Trips", value: rows.length.toLocaleString("en-IN") },
    { label: "Completed", value: rows.filter((t) => t.status === "completed").length },
    { label: "In progress", value: rows.filter((t) => t.status === "in_progress").length },
    { label: "Cancelled", value: rows.filter((t) => t.status === "cancelled").length },
    { label: "Distance", value: `${Math.round(sum(rows, (t) => t.kmNow)).toLocaleString("en-IN")} km` },
  ],
};

// ------------------------------------------------------------------ 4
const attendance: ReportDef<AttendanceRecord & { p?: Person }> = {
  id: "attendance",
  title: "Attendance",
  description: "Employee and third-party check-in/out and exceptions by hub and date.",
  rows: (ctx) => {
    const people = new Map(ctx.people.map((p) => [p.id, p]));
    const from = startOfDay(ctx.range.from).getTime();
    return ctx.attendance
      .filter((a) => inSite(a.hubId, ctx.site) && a.dayStart >= from && a.dayStart <= ctx.range.to.getTime())
      .map((a) => ({ ...a, p: people.get(a.personId) }))
      .sort((a, b) => b.dayStart - a.dayStart || a.personId.localeCompare(b.personId));
  },
  columns: [
    { header: "Date", value: (a) => fmtDate(a.dayStart) },
    { header: "ID", value: (a) => a.personId },
    { header: "Name", value: (a) => a.p?.name },
    { header: "Category", value: (a) => (a.p?.category === "employee" ? "Employee" : "Third party") },
    { header: "Company", value: (a) => a.p?.company },
    { header: "Hub", value: (a) => getSite(a.hubId).name },
    { header: "Shift", value: (a) => SHIFT_HOURS[a.shift].label },
    { header: "Status", value: (a) => ATTENDANCE_LABEL[a.status] },
    { header: "Check-in", value: (a) => (a.checkIn ? fmtTime(a.checkIn) : "") },
    { header: "Check-out", value: (a) => (a.checkOut ? fmtTime(a.checkOut) : "") },
    { header: "Note", value: (a) => (a.pendingSync ? "Device offline: punches not synced yet" : "") },
  ],
  summary: (rows) => {
    const rostered = rows.filter((a) => a.status !== "weekly_off" && a.status !== "leave");
    const present = rostered.filter((a) => a.checkIn !== undefined || a.checkOut !== undefined);
    return [
      { label: "Person-days rostered", value: rostered.length.toLocaleString("en-IN") },
      { label: "Present", value: `${pct(present.length, rostered.length)}%` },
      // Missed check-in, missed check-out and device offline (pending sync): doc 5.6 / 5.10, as on the Attendance page.
      { label: "Exceptions", value: rows.filter((a) => recordExceptions(a).length > 0).length },
    ];
  },
};

// ------------------------------------------------------------------ 5
const FUEL_LABEL = { refuel: "Refuel", drop: "Fuel drop (review needed)", low_fuel: "Low fuel" } as const;

const fuelEvents: ReportDef<FuelEvent> = {
  id: "fuel-events",
  title: "Fuel Events",
  description: "Refuelling, drops/drains, low-fuel and sensor-health events.",
  rows: (ctx) => ctx.fuelEvents.filter((e) => inSite(e.siteId, ctx.site) && inRange(e.time, ctx.range)),
  columns: [
    { header: "Time", value: (e) => fmtDateTime(e.time) },
    { header: "Vehicle", value: (e) => formatPlate(e.vehicleId) },
    { header: "Site", value: (e) => getSite(e.siteId).name },
    { header: "Event", value: (e) => FUEL_LABEL[e.type] },
    { header: "Before (L)", value: (e) => e.beforeL, numeric: true },
    { header: "After (L)", value: (e) => e.afterL, numeric: true },
    { header: "Quantity (L)", value: (e) => (e.type === "low_fuel" ? "" : e.amountL), numeric: true },
    { header: "Duration (min)", value: (e) => e.durationMin || "", numeric: true },
    { header: "Ignition", value: (e) => (e.ignition === "on" ? "On" : "Off") },
    { header: "Location", value: (e) => e.location },
  ],
  summary: (rows, ctx) => [
    { label: "Refuels", value: rows.filter((e) => e.type === "refuel").length },
    { label: "Drops to review", value: rows.filter((e) => e.type === "drop").length },
    { label: "Low fuel", value: rows.filter((e) => e.type === "low_fuel").length },
    { label: "Sensors offline now", value: ctx.devices.filter((d) => d.type === "fuel_sensor" && d.status === "offline" && inSite(d.siteId, ctx.site)).length },
  ],
};

// ------------------------------------------------------------------ 6
interface ConsRow {
  v: Vehicle;
  km: number;
  consumed: number;
  refuelled: number;
  dropped: number;
}

const fuelConsumption: ReportDef<ConsRow> = {
  id: "fuel-consumption",
  title: "Fuel Consumption",
  description: "Vehicle-wise fuel use for the period (sample data).",
  rows: (ctx) => {
    const from = startOfDay(ctx.range.from).getTime();
    const by = new Map<string, ConsRow>();
    for (const d of ctx.fuelDays) {
      if (d.dayStart < from || d.dayStart > ctx.range.to.getTime()) continue;
      const v = ctx.vehicles.find((x) => x.id === d.vehicleId);
      if (!v || !inSite(v.homeSiteId, ctx.site)) continue;
      const row = by.get(v.id) ?? { v, km: 0, consumed: 0, refuelled: 0, dropped: 0 };
      row.km += d.km;
      row.consumed += d.consumedL;
      row.refuelled += d.refuelledL;
      row.dropped += d.droppedL;
      by.set(v.id, row);
    }
    return [...by.values()].sort((a, b) => b.consumed - a.consumed);
  },
  columns: [
    { header: "Vehicle", value: (r) => formatPlate(r.v.id) },
    { header: "Type", value: (r) => r.v.category },
    { header: "Site", value: (r) => getSite(r.v.homeSiteId).name },
    { header: "Distance (km)", value: (r) => r1(r.km), numeric: true },
    { header: "Consumed (L)", value: (r) => r1(r.consumed), numeric: true },
    { header: "L / 100 km", value: (r) => (r.km > 0 ? r1((r.consumed / r.km) * 100) : ""), numeric: true },
    { header: "Refuelled (L)", value: (r) => r1(r.refuelled), numeric: true },
    { header: "Dropped (L)", value: (r) => r1(r.dropped), numeric: true },
  ],
  summary: (rows) => {
    const km = sum(rows, (r) => r.km);
    const l = sum(rows, (r) => r.consumed);
    return [
      { label: "Consumed", value: `${Math.round(l).toLocaleString("en-IN")} L` },
      { label: "Distance", value: `${Math.round(km).toLocaleString("en-IN")} km` },
      { label: "Average", value: km > 0 ? `${r1((l / km) * 100)} L / 100 km` : "–" },
    ];
  },
};

// ------------------------------------------------------------------ 7
const SEV = { critical: "Critical", high: "High", medium: "Medium", low: "Low" } as const;
const CAT = { fuel: "Fuel", gps: "GPS / Vehicle", anpr: "ANPR / Weighbridge", attendance: "Attendance", inventory: "Inventory" } as const;
const STATUS = { open: "Open", acknowledged: "Acknowledged", resolved: "Resolved" } as const;

const signals: ReportDef<SignalRow> = {
  id: "signals",
  title: "Signals",
  description: "Event and alert history by category, severity and site.",
  rows: (ctx) => ctx.signals.filter((s) => inSite(s.siteId, ctx.site) && inRange(s.time, ctx.range)),
  columns: [
    { header: "Time", value: (s) => fmtDateTime(s.time) },
    { header: "Category", value: (s) => CAT[s.category] },
    { header: "Event", value: (s) => s.title },
    { header: "Vehicle / person", value: (s) => s.subject.label },
    { header: "Site / hub", value: (s) => getSite(s.siteId).name },
    { header: "Severity", value: (s) => SEV[s.severity] },
    { header: "Status", value: (s) => STATUS[s.status] },
    { header: "Detail", value: (s) => s.detail },
  ],
  summary: (rows) => [
    { label: "Events", value: rows.length.toLocaleString("en-IN") },
    { label: "Critical", value: rows.filter((s) => s.severity === "critical").length },
    { label: "High", value: rows.filter((s) => s.severity === "high").length },
    { label: "Still open", value: rows.filter((s) => s.status !== "resolved").length },
  ],
};

// ------------------------------------------------------------------ 8
const weighbridge: ReportDef<WeighmentView> = {
  id: "anpr-weighbridge",
  title: "ANPR / Weighbridge",
  description: "Recognitions, weighments, unmatched records and net material weight.",
  rows: (ctx) => ctx.wb.weighments.filter((w) => inSite(w.siteId, ctx.site) && inRange(w.first.time, ctx.range)),
  columns: [
    { header: "Ticket", value: (w) => w.id },
    { header: "Site", value: (w) => getSite(w.siteId).name },
    { header: "Vehicle", value: (w) => formatPlate(w.plate) },
    { header: "Class", value: (w) => CLASS_LABEL[w.cls] },
    { header: "Direction", value: (w) => (w.direction === "outward" ? "Outward" : "Inward") },
    { header: "Material", value: (w) => w.material },
    { header: "In", value: (w) => fmtDateTime(w.first.time) },
    { header: "Tare (kg)", value: (w) => w.tareKg, numeric: true },
    { header: "Gross (kg)", value: (w) => w.grossKg, numeric: true },
    { header: "Net (kg)", value: (w) => w.netKg, numeric: true },
    { header: "Out", value: (w) => (w.second ? fmtDateTime(w.second.time) : "") },
    { header: "Status", value: (w) => (w.status === "completed" ? "Completed" : "In progress") },
    { header: "ANPR reads", value: (w) => w.linkedDetectionIds.length, numeric: true },
    { header: "Exceptions", value: (w) => w.exceptions.map((e) => EXCEPTION_LABEL[e]).join("; ") },
  ],
  summary: (rows, ctx) => {
    const dets = ctx.wb.detections.filter((d) => inSite(d.siteId, ctx.site) && inRange(d.time, ctx.range));
    return [
      { label: "Recognitions", value: dets.filter((d) => d.status !== "failed").length.toLocaleString("en-IN") },
      { label: "Weighments", value: rows.length.toLocaleString("en-IN") },
      { label: "Unmatched", value: rows.filter((w) => w.exceptions.includes("no_anpr")).length + dets.filter((d) => !d.linkedWeighmentId).length },
      { label: "Net material", value: `${(sum(rows, (w) => w.netKg ?? 0) / 1000).toLocaleString("en-IN", { maximumFractionDigits: 1 })} t` },
    ];
  },
};

// ------------------------------------------------------------------ 9
interface HubRow {
  hub: string;
  vehicles: number;
  online: number;
  people: number;
  presentPct: number;
  device: string;
  deviceStatus: string;
  lastSync: string;
  weighments: number;
  openSignals: number;
}

const hubSummary: ReportDef<HubRow> = {
  id: "hub-summary",
  title: "Hub Summary",
  description: "Hub-wise vehicles, attendance and device health.",
  rows: (ctx) => {
    const from = startOfDay(ctx.range.from).getTime();
    return SITES.filter((s) => inSite(s.id, ctx.site)).map((s) => {
      const vs = ctx.vehicles.filter((v) => v.homeSiteId === s.id);
      const recs = ctx.attendance.filter((a) => a.hubId === s.id && a.dayStart >= from && a.dayStart <= ctx.range.to.getTime() && a.status !== "weekly_off" && a.status !== "leave");
      const dev = ctx.devices.find((d) => d.type === "attendance" && d.siteId === s.id);
      return {
        hub: `${s.name} · ${s.location}`,
        vehicles: vs.length,
        online: vs.filter((v) => v.fitment === "fitted" && v.status !== "offline").length,
        people: ctx.people.filter((p) => p.hubId === s.id).length,
        presentPct: pct(recs.filter((a) => a.checkIn !== undefined || a.checkOut !== undefined).length, recs.length),
        device: dev?.id ?? "",
        deviceStatus: dev?.status === "online" ? "Online" : "Offline",
        lastSync: dev ? fmtDateTime(deviceLastSync(dev, ctx.now, ctx.generatedAt)) : "",
        weighments: ctx.wb.weighments.filter((w) => w.siteId === s.id && inRange(w.first.time, ctx.range)).length,
        openSignals: ctx.signals.filter((x) => x.siteId === s.id && x.status === "open").length,
      };
    });
  },
  columns: [
    { header: "Hub", value: (r) => r.hub },
    { header: "Vehicles", value: (r) => r.vehicles, numeric: true },
    { header: "Online now", value: (r) => r.online, numeric: true },
    { header: "People", value: (r) => r.people, numeric: true },
    { header: "Attendance (%)", value: (r) => r.presentPct, numeric: true },
    { header: "Attendance device", value: (r) => r.device },
    { header: "Device status", value: (r) => r.deviceStatus },
    { header: "Last sync", value: (r) => r.lastSync },
    { header: "Weighments", value: (r) => r.weighments, numeric: true },
    { header: "Open signals", value: (r) => r.openSignals, numeric: true },
  ],
};

export const REPORTS: readonly AnyReport[] = [fleetStatus, utilisation, tripDetails, attendance, fuelEvents, fuelConsumption, signals, weighbridge, hubSummary];
