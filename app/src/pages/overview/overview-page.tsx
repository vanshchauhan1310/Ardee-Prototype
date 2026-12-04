import { Children, cloneElement, isValidElement, useMemo, type ReactNode } from "react";
import { Link, useNavigate } from "react-router";
import { addDays, startOfDay, subDays } from "date-fns";
import { ArrowRight, CalendarCheck, Droplet, Fuel, Gauge, Handshake, Navigation, Pause, Route, Scale, Truck, UserCheck, Wifi, WifiOff } from "lucide-react";
import { Pill, SEVERITY_LABEL, SEVERITY_TONE, SeverityBadge } from "@/components/common/badges";
import { SimpleTable, type Column } from "@/components/common/simple-table";
import { StatCard } from "@/components/common/stat-card";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import type { PageId } from "@/config/nav";
import { SITES, getSite, type Site } from "@/config/sites";
import { isRostered } from "@/data/attendance";
import { SEVERITY_ORDER } from "@/data/signals";
import { kmSoFar } from "@/data/trips";
import type { AttendanceRecord, AttendanceStatus, FuelEventType, Person, PersonCategory } from "@/data/types";
import { fmtDuration, fmtKm, fmtL, fmtNum, fmtWhen, pct } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useFilters } from "@/store/filters";
import {
  inRange,
  inSite,
  useAttendance,
  useDevices,
  useFuelData,
  useFuelDays,
  useFuelEvents,
  useGeneratedAt,
  usePeople,
  useSignals,
  useTrips,
  useVehicles,
  useWeighbridge,
  type SignalRow,
} from "@/store/selectors";
import { isPresent } from "../attendance/attendance-meta";
import { CATEGORY_META, ONGOING_TYPES, canSeeSignal } from "../signals/signal-meta";
import { AttendanceTrend, FuelTrend, VehicleStatusPie, type AttendanceDay, type FuelTrendDay, type StatusPart } from "./overview-charts";

interface HubRow {
  site: Site;
  vehicles: number;
  fitted: number;
  online: number;
  moving: number;
  people: number;
  scheduled: number;
  checkedIn: number;
  checkedOut: number;
  yetToCheckIn: number;
  pendingSync: boolean;
}

const ASSIGN_TYPES = new Set(["wb.unmatched", "anpr.unregistered"]);
/** The Fuel Alerts card: refuels, drops and low fuel (sensor health is shown on its own line). */
const FUEL_ALERT_TYPES = new Set(["fuel.refuel", "fuel.drop", "fuel.low"]);
/** A fuel event's signal id is `<type>:<event id>` (data/signals.ts). */
const FUEL_SIGNAL_TYPE: Record<FuelEventType, string> = { refuel: "fuel.refuel", drop: "fuel.drop", low_fuel: "fuel.low" };
const REVIEW_TYPES = new Set(["fuel.drop", "gps.overspeed", "wb.overload", "wb.tare_mismatch", "anpr.check", "anpr.failed"]);

function actionLabel(s: SignalRow): string {
  if (ASSIGN_TYPES.has(s.type)) return "Assign";
  if (REVIEW_TYPES.has(s.type)) return "Review";
  if (s.type === "wb.open_too_long") return "Open";
  return "View";
}

/** Doc section 4: KPI cards, summaries, "Needs your action" and recent activity. */
export function OverviewPage() {
  const { range, site, now, role, rangeText } = useFilters();
  const nowMs = now.getTime();
  const navigate = useNavigate();
  const vehicles = useVehicles();
  const people = usePeople();
  const trips = useTrips();
  const attendance = useAttendance();
  const fuelData = useFuelData();
  const fuelDays = useFuelDays();
  const fuelEvents = useFuelEvents();
  const wb = useWeighbridge();
  const signals = useSignals();
  const devices = useDevices();
  const generatedAt = useGeneratedAt();

  const go = (page: PageId, path: string) => (role.pages.includes(page) ? () => navigate(path) : undefined);

  const sites = useMemo(() => SITES.filter((s) => inSite(s.id, site)), [site]);
  const fleet = useMemo(() => vehicles.filter((v) => inSite(v.homeSiteId, site)), [vehicles, site]);
  const fitted = fleet.filter((v) => v.fitment === "fitted");
  const offline = fitted.filter((v) => v.status === "offline");
  const online = fitted.filter((v) => v.status !== "offline");
  const moving = fitted.filter((v) => v.status === "moving");
  const stopped = fitted.filter((v) => v.status === "stopped");
  const idle = fitted.filter((v) => v.status === "idle");
  const noGps = fleet.length - fitted.length;
  const ownFleet = fleet.filter((v) => v.ownership === "ardee").length;
  // offlineForMin is counted back from when the data was generated.
  const longestOfflineMin = offline.reduce((m, v) => (v.offlineForMin === undefined ? m : Math.max(m, v.offlineForMin + (nowMs - generatedAt) / 60_000)), 0);

  const rangeTrips = useMemo(() => trips.filter((t) => inSite(t.siteId, site) && inRange(t.start, range)), [trips, site, range]);
  const tripsCompleted = rangeTrips.filter((t) => t.status === "completed").length;
  const tripsInProgress = rangeTrips.filter((t) => t.status === "in_progress").length;
  const tripsCancelled = rangeTrips.filter((t) => t.status === "cancelled").length;
  const distance = rangeTrips.reduce((s, t) => s + kmSoFar(t, nowMs), 0);

  const todayStart = useMemo(() => attendance.reduce((m, a) => Math.max(m, a.dayStart), 0), [attendance]);
  const today = useMemo(() => attendance.filter((a) => a.dayStart === todayStart && inSite(a.hubId, site)), [attendance, todayStart, site]);
  const personById = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);
  const driverAttendance = (category: PersonCategory) => {
    const isGroup = (p: Person | undefined) => !!p && p.isDriver && p.category === category;
    return attendanceGroup(
      today.filter((a) => isGroup(personById.get(a.personId))),
      people.filter((p) => inSite(p.hubId, site) && isGroup(p)).length,
    );
  };
  // Fleet attendance: drivers only. Fixed drivers are Ardee employees; contractual drivers come from vendors.
  const fixedDrivers = driverAttendance("employee");
  const contractDrivers = driverAttendance("third_party");
  const allDrivers = addGroups(fixedDrivers, contractDrivers);

  const fuelInRange = useMemo(() => fuelEvents.filter((e) => inSite(e.siteId, site) && inRange(e.time, range)), [fuelEvents, site, range]);
  // Doc 4.2 "Fuel Alerts": open fuel drain/drop, refuelling and low-fuel alerts (not sensor health).
  const openFuel = useMemo(
    () => signals.filter((s) => s.category === "fuel" && s.status === "open" && inSite(s.siteId, site) && inRange(s.time, range)),
    [signals, site, range],
  );
  const fuelAlerts = openFuel.filter((s) => FUEL_ALERT_TYPES.has(s.type));
  // Sensors offline right now (not "since the start of the range"): the Fuel & Energy page's count.
  const sensorsOffline = useMemo(() => {
    const status = new Map(devices.filter((d) => d.type === "fuel_sensor").map((d) => [d.vehicleId, d.status]));
    return vehicles.filter((v) => inSite(v.homeSiteId, site) && v.fuelSensorId && fuelData.byVehicle.has(v.id) && status.get(v.id) !== "online").length;
  }, [devices, vehicles, fuelData, site]);
  const openRefuels = fuelAlerts.filter((s) => s.type === "fuel.refuel").length;
  const openDrops = fuelAlerts.filter((s) => s.type === "fuel.drop").length;
  const openLow = fuelAlerts.filter((s) => s.type === "fuel.low").length;
  const openFuelIds = new Set(fuelAlerts.map((s) => s.id));
  const openLitres = (t: FuelEventType) =>
    fuelInRange.filter((e) => e.type === t && openFuelIds.has(`${FUEL_SIGNAL_TYPE[t]}:${e.id}`)).reduce((s, e) => s + e.amountL, 0);

  // Fuel consumed: the same sum as the Fuel & Energy page's "Consumed" card (sensor vehicles, whole days in the range).
  const sensorIds = useMemo(() => new Set(fleet.filter((v) => v.fuelSensorId && fuelData.byVehicle.has(v.id)).map((v) => v.id)), [fleet, fuelData]);
  const dayFrom = startOfDay(range.from).getTime();
  const rangeFuelDays = useMemo(
    () => fuelDays.filter((d) => sensorIds.has(d.vehicleId) && d.dayStart >= dayFrom && d.dayStart <= range.to.getTime()),
    [fuelDays, sensorIds, dayFrom, range],
  );
  const consumedL = rangeFuelDays.reduce((s, d) => s + d.consumedL, 0);
  const sensorKm = rangeFuelDays.reduce((s, d) => s + d.km, 0);

  // Charts row. Trends cover the date range when it spans a week or more, otherwise the last 14 days up to today.
  const trend = useMemo(() => {
    const today0 = startOfDay(now).getTime();
    const from = startOfDay(range.from).getTime();
    const to = Math.min(startOfDay(range.to).getTime(), today0);
    const long = to >= startOfDay(addDays(from, 6)).getTime();
    const start = long ? from : startOfDay(subDays(now, 13)).getTime();
    const end = long ? to : today0;
    const days: number[] = [];
    for (let d = new Date(start); d.getTime() <= end; d = addDays(d, 1)) days.push(startOfDay(d).getTime());
    return { days, today0, label: long ? rangeText : "Last 14 days" };
  }, [now, range, rangeText]);

  const attendanceTrend: AttendanceDay[] = useMemo(() => {
    const byDay = new Map(trend.days.map((d) => [d, { fixed: [0, 0] as [number, number], contract: [0, 0] as [number, number] }]));
    for (const a of attendance) {
      const slot = byDay.get(a.dayStart);
      if (!slot || !inSite(a.hubId, site) || !isRostered(a)) continue;
      const p = personById.get(a.personId);
      if (!p?.isDriver) continue;
      const c = p.category === "employee" ? slot.fixed : slot.contract;
      c[1]++;
      if (isPresent(a)) c[0]++;
    }
    const rate = ([n, of]: [number, number]) => (of ? Math.round((n / of) * 100) : null);
    return trend.days.map((d) => {
      const s = byDay.get(d)!;
      return { day: d, isToday: d === trend.today0, fixed: rate(s.fixed), contract: rate(s.contract), fixedOf: s.fixed, contractOf: s.contract };
    });
  }, [attendance, trend, site, personById]);

  const fuelTrend: FuelTrendDay[] = useMemo(() => {
    const byDay = new Map(trend.days.map((d) => [d, { consumedL: 0, km: 0 }]));
    for (const f of fuelDays) {
      const slot = sensorIds.has(f.vehicleId) ? byDay.get(f.dayStart) : undefined;
      if (!slot) continue;
      slot.consumedL += f.consumedL;
      slot.km += f.km;
    }
    return trend.days.map((d) => ({ day: d, isToday: d === trend.today0, ...byDay.get(d)! }));
  }, [fuelDays, sensorIds, trend]);

  const statusParts: StatusPart[] = [
    { label: "Moving", value: moving.length, color: "var(--status-success)" },
    { label: "Stopped", value: stopped.length, color: "var(--status-info)" },
    { label: "Idle", value: idle.length, color: "var(--status-warning)" },
    { label: "Offline", value: offline.length, color: "var(--status-danger)" },
    { label: "No GPS", value: noGps, color: "var(--status-neutral)", opacity: 0.4 },
  ];

  const weighments = useMemo(() => wb.weighments.filter((w) => inSite(w.siteId, site) && inRange(w.first.time, range)), [wb, site, range]);
  const wbCompleted = weighments.filter((w) => w.status === "completed").length;
  // Net weight of completed tickets, split by direction: outward = material leaving, inward = arriving.
  const wbNetKg = (direction: "inward" | "outward") =>
    weighments.reduce((s, w) => s + (w.status === "completed" && w.direction === direction && w.netKg ? w.netKg : 0), 0);
  const wbOutKg = wbNetKg("outward");
  const wbInKg = wbNetKg("inward");
  const wbSites = sites.filter((s) => s.weighbridge);
  // Completed outward tickets: one per dispatch trip.
  const wbDispatched = weighments.filter((w) => w.status === "completed" && w.direction === "outward").length;
  // Completed inward tickets: the truck unloaded and left empty.
  const wbUnloaded = weighments.filter((w) => w.status === "completed" && w.direction === "inward").length;

  const visibleSignals = useMemo(() => signals.filter((s) => canSeeSignal(role, s) && inSite(s.siteId, site)), [signals, role, site]);
  const needsAction = useMemo(
    () =>
      visibleSignals
        .filter(
          (s) =>
            s.status === "open" &&
            (s.severity === "critical" || s.severity === "high") &&
            (inRange(s.time, range) || ONGOING_TYPES.has(s.type)),
        )
        .sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || b.time - a.time),
    [visibleSignals, range],
  );
  const activity = useMemo(
    () =>
      visibleSignals
        .filter((s) => s.time <= nowMs && inRange(s.time, range))
        .sort((a, b) => b.time - a.time)
        .slice(0, 15),
    [visibleSignals, nowMs, range],
  );

  const hubRows: HubRow[] = useMemo(
    () =>
      sites.map((s) => {
        const vs = vehicles.filter((v) => v.homeSiteId === s.id);
        const fit = vs.filter((v) => v.fitment === "fitted");
        const recs = attendance.filter((a) => a.dayStart === todayStart && a.hubId === s.id);
        return {
          site: s,
          vehicles: vs.length,
          fitted: fit.length,
          online: fit.filter((v) => v.status !== "offline").length,
          moving: fit.filter((v) => v.status === "moving").length,
          people: people.filter((p) => p.hubId === s.id).length,
          scheduled: recs.filter(isRostered).length,
          checkedIn: recs.filter((a) => a.status === "checked_in").length,
          checkedOut: recs.filter((a) => a.status === "checked_out").length,
          yetToCheckIn: recs.filter((a) => a.status === "yet_to_check_in").length,
          pendingSync: recs.some((a) => a.pendingSync),
        };
      }),
    [sites, vehicles, people, attendance, todayStart],
  );

  const openSignal = (s: SignalRow) => navigate(s.link ?? `/signals?signal=${encodeURIComponent(s.id)}`);

  const actionColumns: Column<SignalRow>[] = [
    { key: "sev", header: "Severity", cell: (s) => <SeverityBadge severity={s.severity} /> },
    {
      key: "event",
      header: "Alert / exception",
      cell: (s) => (
        <div className="max-w-[320px]">
          <div className="font-medium">{s.title}</div>
          <div className="text-muted-foreground truncate text-xs" title={s.detail}>
            {s.detail}
          </div>
        </div>
      ),
    },
    { key: "subject", header: "Vehicle / person", cell: (s) => <span className="whitespace-nowrap">{s.subject.label}</span> },
    { key: "site", header: "Site", cell: (s) => <span className="whitespace-nowrap">{getSite(s.siteId).name}</span> },
    { key: "time", header: "Since", cell: (s) => <span className="whitespace-nowrap tabular-nums">{fmtWhen(s.time, nowMs)}</span> },
    {
      key: "action",
      header: <span className="sr-only">Action</span>,
      cell: (s) => (
        <Button
          variant="outline"
          size="sm"
          onClick={(e) => {
            e.stopPropagation();
            openSignal(s);
          }}
        >
          {actionLabel(s)}
        </Button>
      ),
    },
  ];

  const hubColumns: Column<HubRow>[] = [
    {
      key: "hub",
      header: "Site / hub",
      cell: (r) => (
        <div>
          <div className="font-medium">{r.site.name}</div>
          <div className="text-muted-foreground text-xs">{r.site.location}</div>
        </div>
      ),
    },
    { key: "veh", header: "Vehicles", numeric: true, cell: (r) => r.vehicles },
    { key: "fit", header: "GPS fitted", numeric: true, cell: (r) => r.fitted },
    { key: "on", header: "Online", numeric: true, cell: (r) => r.online },
    { key: "mov", header: "Moving", numeric: true, cell: (r) => r.moving },
    { key: "ppl", header: "People", numeric: true, cell: (r) => r.people },
    { key: "sch", header: "Scheduled today", numeric: true, cell: (r) => r.scheduled },
    { key: "in", header: "Checked in", numeric: true, cell: (r) => r.checkedIn },
    { key: "out", header: "Checked out", numeric: true, cell: (r) => r.checkedOut },
    {
      key: "yet",
      header: "Yet to check in",
      numeric: true,
      cell: (r) => (
        <span className="inline-flex items-center gap-1.5">
          {r.pendingSync && <Pill tone="warning">Pending sync</Pill>}
          {r.yetToCheckIn}
        </span>
      ),
    },
  ];

  return (
    <>
      <PageHeader page="overview" />
      <div className="space-y-4 p-6">
        <KpiRow title="Fleet" note="Right now" className="md:grid-cols-3 xl:grid-cols-5">
          <StatCard
            label="Total Fleet"
            icon={<Truck className="size-3.5" aria-hidden />}
            value={fleet.length}
            sub={`${ownFleet} Ardee · ${fleet.length - ownFleet} vendor`}
            hint="All vehicles in the site filter: Ardee's own and vendors'."
            onClick={go("vehicles", "/vehicles")}
          />
          <StatCard
            label="Vehicles Online"
            icon={<Wifi className="size-3.5" aria-hidden />}
            value={online.length}
            sub={`of ${fitted.length} GPS-fitted (${pct(online.length, fitted.length)}%)`}
            hint="GPS-fitted vehicles reporting right now."
            tone="success"
            onClick={go("live-map", "/live-map")}
          />
          <StatCard label="Moving" icon={<Navigation className="size-3.5" aria-hidden />} value={moving.length} hint="GPS-fitted vehicles driving right now." tone="info" onClick={go("live-map", "/live-map")} />
          <StatCard
            label="Stopped"
            icon={<Pause className="size-3.5" aria-hidden />}
            value={stopped.length + idle.length}
            sub={idle.length ? `${stopped.length} stopped · ${idle.length} idle` : `${stopped.length} stopped`}
            hint="Online but not moving. Idle = engine on."
            onClick={go("live-map", "/live-map")}
          />
          <StatCard
            label="Vehicles Offline"
            icon={<WifiOff className="size-3.5" aria-hidden />}
            value={offline.length}
            sub={longestOfflineMin > 0 ? `longest ${fmtDuration(longestOfflineMin)}` : undefined}
            hint="GPS-fitted vehicles not reporting right now."
            tone={offline.length ? "danger" : "neutral"}
            onClick={go("vehicles", "/vehicles")}
          />
        </KpiRow>

        <KpiRow title="Fleet Attendance" note="Today" className="grid-cols-1 sm:grid-cols-3">
          <StatCard
            label="Total Attendance"
            icon={<CalendarCheck className="size-3.5" aria-hidden />}
            value={<Ratio part={allDrivers.present} whole={allDrivers.scheduled} />}
            sub={`${pct(allDrivers.present, allDrivers.scheduled)}% present`}
            hint={`Fixed + contractual. Drivers checked in or out today, of those scheduled (not on leave or weekly off). ${attendanceSub(allDrivers, `${allDrivers.registered} drivers`)}.`}
            tone="success"
            onClick={go("attendance", "/attendance")}
          />
          <StatCard
            label="Fixed Drivers"
            icon={<UserCheck className="size-3.5" aria-hidden />}
            value={<Ratio part={fixedDrivers.present} whole={fixedDrivers.scheduled} />}
            sub={`${pct(fixedDrivers.present, fixedDrivers.scheduled)}% present`}
            hint={`Ardee's own drivers. Drivers checked in or out today, of those scheduled (not on leave or weekly off). ${attendanceSub(fixedDrivers, `${fixedDrivers.registered} drivers`)}.`}
            onClick={go("attendance", "/attendance")}
          />
          <StatCard
            label="Contractual Drivers"
            icon={<Handshake className="size-3.5" aria-hidden />}
            value={<Ratio part={contractDrivers.present} whole={contractDrivers.scheduled} />}
            sub={`${pct(contractDrivers.present, contractDrivers.scheduled)}% present`}
            hint={`Vendor (third-party) drivers. Drivers checked in or out today, of those scheduled (not on leave or weekly off). ${attendanceSub(contractDrivers, `${contractDrivers.registered} drivers`)}.`}
            onClick={go("attendance", "/attendance")}
          />
        </KpiRow>

        <KpiRow title="Trips, fuel & weighbridge" note={rangeText} className="md:grid-cols-3 xl:grid-cols-5">
          <StatCard
            label="Trips"
            icon={<Route className="size-3.5" aria-hidden />}
            value={tripsCompleted + tripsInProgress}
            sub={`${tripsCompleted} completed · ${tripsInProgress} in progress`}
            hint={`Trips started in the range by GPS-fitted Ardee vehicles.${tripsCancelled ? ` ${tripsCancelled} cancelled, not counted.` : ""}`}
            onClick={go("trips", "/trips")}
          />
          <StatCard label="Distance Travelled" icon={<Gauge className="size-3.5" aria-hidden />} value={fmtKm(distance)} hint="Km of completed trips plus the part driven of trips in progress. Same as the Trips page." onClick={go("trips", "/trips")} />
          <StatCard
            label="Fuel Consumed"
            icon={<Droplet className="size-3.5" aria-hidden />}
            value={fmtL(consumedL)}
            sub={consumedL > 0 ? `${fmtNum(sensorKm / consumedL, 2)} km/L` : undefined}
            hint={`Fuel used by the ${sensorIds.size} fuel-sensor vehicles over the range's days. Same as the Fuel & Energy page.`}
            onClick={go("fuel-energy", "/fuel-energy?tab=consumption")}
          />
          <StatCard
            label="Fuel Alerts"
            icon={<Fuel className="size-3.5" aria-hidden />}
            value={fuelAlerts.length}
            sub={`${openRefuels} refuels · ${openDrops} drops · ${openLow} low`}
            hint={`Open refuel (${fmtL(openLitres("refuel"))}), drop (${fmtL(openLitres("drop"))}) and low-fuel alerts in the range.${sensorsOffline ? ` ${sensorsOffline} fuel sensor${sensorsOffline === 1 ? "" : "s"} offline now.` : ""}`}
            tone={openDrops ? "danger" : fuelAlerts.length ? "warning" : "neutral"}
            onClick={go("fuel-energy", "/fuel-energy?tab=events")}
          />
          <StatCard
            label="Weighbridge transactions"
            icon={<Scale className="size-3.5" aria-hidden />}
            value={
              wbSites.length ? (
                <>
                  {fmtNum(weighments.length)}
                  <span className="text-muted-foreground text-base font-medium"> / {fmtTonnes(wbOutKg)}</span>
                </>
              ) : (
                weighments.length
              )
            }
            sub={
              wbSites.length
                ? `${wbCompleted} completed · ${weighments.length - wbCompleted} open`
                : "no weighbridge here"
            }
            hint={
              wbSites.length
                ? `Tickets / net weight out, all trucks incl. vendors. ${wbDispatched} loads out; ${fmtTonnes(wbInKg)} in (${wbUnloaded} unloaded).`
                : undefined
            }
            onClick={go("weighbridge", "/weighbridge?tab=weighments")}
          />
        </KpiRow>

        <div className="grid gap-4 lg:grid-cols-3">
          <Section title="Vehicle status" note="Right now" to={role.pages.includes("live-map") ? "/live-map" : undefined}>
            <VehicleStatusPie parts={statusParts} />
            <p className="text-muted-foreground mt-3 text-xs">No GPS: vendor vehicles and Ardee vehicles without a tracker, seen only at the gate.</p>
          </Section>
          <Section title="Fleet attendance trend" note={trend.label} to={role.pages.includes("attendance") ? "/attendance" : undefined}>
            <AttendanceTrend rows={attendanceTrend} />
          </Section>
          <Section title="Fuel trend" note={trend.label} to={role.pages.includes("fuel-energy") ? "/fuel-energy?tab=consumption" : undefined}>
            <FuelTrend rows={fuelTrend} vehicles={sensorIds.size} />
          </Section>
        </div>

        <div className="grid gap-4 xl:grid-cols-3">
          <div className="space-y-2 xl:col-span-2">
            <div className="flex items-baseline gap-2">
              <h2 className="text-sm font-semibold">Needs your action</h2>
              <span className="text-muted-foreground text-xs">Critical and high, not yet looked at · {fmtNum(needsAction.length)}</span>
              {role.pages.includes("signals") && (
                <Link to="/signals" className="text-primary ml-auto inline-flex items-center gap-1 text-xs font-medium hover:underline">
                  All signals <ArrowRight className="size-3" aria-hidden />
                </Link>
              )}
            </div>
            <SimpleTable
              columns={actionColumns}
              rows={needsAction}
              rowKey={(s) => s.id}
              onRowClick={role.pages.includes("signals") ? (s) => navigate(`/signals?signal=${encodeURIComponent(s.id)}`) : undefined}
              pageSize={8}
              dense
              empty="Nothing critical or high is waiting. Good."
            />
          </div>

          <div className="space-y-2">
            <h2 className="text-sm font-semibold">Recent activity</h2>
            <div className="bg-card rounded-lg border">
              {activity.length === 0 ? (
                <p className="text-muted-foreground px-4 py-10 text-center text-sm">No activity for these filters.</p>
              ) : (
                <ul className="divide-y">
                  {activity.map((s) => {
                    const C = CATEGORY_META[s.category];
                    return (
                      <li key={s.id}>
                        <button type="button" onClick={() => openSignal(s)} className="hover:bg-muted/50 flex w-full items-start gap-3 px-4 py-2 text-left">
                          <C.icon className="text-muted-foreground mt-0.5 size-4 shrink-0" aria-label={C.label} />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 text-sm">
                              <span className="truncate font-medium">{s.title}</span>
                              {s.severity !== "low" && (
                                <Pill tone={SEVERITY_TONE[s.severity]} className="ml-auto">
                                  {SEVERITY_LABEL[s.severity]}
                                </Pill>
                              )}
                            </div>
                            <div className="text-muted-foreground truncate text-xs">
                              {s.subject.label} · {getSite(s.siteId).name}
                            </div>
                          </div>
                          <span className="text-muted-foreground shrink-0 text-xs tabular-nums">{fmtWhen(s.time, nowMs)}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>
        </div>

        <div className="space-y-2">
          <h2 className="text-sm font-semibold">Sites / hubs</h2>
          <SimpleTable
            columns={hubColumns}
            rows={hubRows}
            rowKey={(r) => r.site.id}
            onRowClick={role.pages.includes("attendance") ? (r) => navigate(`/attendance?hub=${r.site.id}`) : undefined}
            dense
          />
          <p className="text-muted-foreground text-xs">Vehicle counts are right now; attendance is today's roster.</p>
        </div>
      </div>
    </>
  );
}

/** One row of KPI cards with its heading and the time it covers ("Right now", "Today", the date range). */
function KpiRow({ title, note, className, children }: { title: string; note: string; className?: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="space-y-2">
      <div className="flex items-baseline gap-2">
        <h2 className="text-sm font-semibold">{title}</h2>
        <span className="text-muted-foreground text-xs">{note}</span>
      </div>
      <div className={cn("grid grid-cols-2 gap-3", className)}>
        {Children.map(children, (card) =>
          isValidElement<{ sub?: ReactNode }>(card) && card.props.sub ? cloneElement(card, { sub: <Highlighted>{card.props.sub}</Highlighted> }) : card,
        )}
      </div>
    </section>
  );
}

/** Colours for the parts of a sub line, in turn: "38 Ardee" blue, "12 vendor" copper, a third part teal, then blue again. */
const SUB_PART_COLOURS = ["text-kpi-sub-1", "text-kpi-sub-2", "text-kpi-sub-3"] as const;

/** A KPI card's sub line, each " · " part in its own colour, the same order on every card. */
function Highlighted({ children }: { children: ReactNode }) {
  if (typeof children !== "string") return <span className={cn(SUB_PART_COLOURS[0], "font-medium")}>{children}</span>;
  const parts = children.split(" · ");
  return (
    <>
      {parts.map((part, i) => (
        <span key={i}>
          {i > 0 && <span className="text-muted-foreground"> · </span>}
          <span className={cn(SUB_PART_COLOURS[i % SUB_PART_COLOURS.length], "font-medium")}>{part}</span>
        </span>
      ))}
    </>
  );
}

/** "100 / 109": present out of scheduled. */
/** "100 / 109", or "320 t / 49" when the part is already formatted. */
function Ratio({ part, whole, suffix }: { part: number | string; whole: number; suffix?: string }) {
  return (
    <>
      {typeof part === "number" ? fmtNum(part) : part}
      <span className="text-muted-foreground text-base font-medium">
        {" "}
        / {fmtNum(whole)}
        {suffix && ` ${suffix}`}
      </span>
    </>
  );
}

/** "320.4 t": the Weighbridge page's "Material out / in (net)" format, so the two read the same. */
function fmtTonnes(kg: number): string {
  return `${fmtNum(kg / 1000, 1)} t`;
}

interface AttendanceGroup {
  registered: number;
  /** Rostered today: everyone except leave and weekly off. */
  scheduled: number;
  /** Checked in or already checked out. */
  present: number;
  yet: number;
  absent: number;
  leave: number;
  off: number;
}

function attendanceGroup(recs: readonly AttendanceRecord[], registered: number): AttendanceGroup {
  const n = (s: AttendanceStatus) => recs.filter((a) => a.status === s).length;
  return {
    registered,
    scheduled: recs.filter(isRostered).length,
    present: n("checked_in") + n("checked_out"),
    yet: n("yet_to_check_in"),
    absent: n("absent"),
    leave: n("leave"),
    off: n("weekly_off"),
  };
}

function addGroups(a: AttendanceGroup, b: AttendanceGroup): AttendanceGroup {
  return {
    registered: a.registered + b.registered,
    scheduled: a.scheduled + b.scheduled,
    present: a.present + b.present,
    yet: a.yet + b.yet,
    absent: a.absent + b.absent,
    leave: a.leave + b.leave,
    off: a.off + b.off,
  };
}

/** The lead text, then only the parts that aren't zero. Present + yet + absent = scheduled. */
function attendanceSub(g: AttendanceGroup, lead: string): string {
  return [lead, g.yet && `${g.yet} yet to check in`, g.absent && `${g.absent} absent`, g.leave && `${g.leave} on leave`, g.off && `${g.off} weekly off`]
    .filter(Boolean)
    .join(" · ");
}

function Section({ title, note, to, children }: { title: string; note?: string; to?: string; children: ReactNode }) {
  return (
    <section className="bg-card rounded-lg border px-4 py-3 shadow-xs">
      <div className="mb-3 flex items-baseline gap-2">
        <h2 className="text-sm font-semibold">{title}</h2>
        {note && <span className="text-muted-foreground text-xs">{note}</span>}
        {to && (
          <Link to={to} className="text-primary ml-auto inline-flex items-center gap-1 text-xs font-medium hover:underline">
            Open <ArrowRight className="size-3" aria-hidden />
          </Link>
        )}
      </div>
      {children}
    </section>
  );
}
