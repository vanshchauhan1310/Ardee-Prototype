import { useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import { Download, X } from "lucide-react";
import { Pill } from "@/components/common/badges";
import { FilterBar, FilterSelect } from "@/components/common/filters";
import { PlateText } from "@/components/common/plate";
import { SimpleTable, type Column } from "@/components/common/simple-table";
import { StatCard } from "@/components/common/stat-card";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { getSite } from "@/config/sites";
import { formatPlate } from "@/data/plates";
import { kmSoFar } from "@/data/trips";
import type { Trip, Vehicle } from "@/data/types";
import { csvName, downloadCsv, toCsv, type CsvColumn } from "@/lib/csv";
import { fmtDateTime, fmtDuration, fmtKm, fmtNum, fmtWhen } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useFilters } from "@/store/filters";
import { inRange, inSite, usePeople, useThresholds, useTrips, useVehicles, useWeighbridge } from "@/store/selectors";
import { KIND_LABEL, KIND_TONE, loadKind, type LoadKind, type TripLoad } from "./trip-load";
import { TripSheet } from "./trip-sheet";
import { TRIP_STATUS_LABEL, TRIP_STATUS_TONE, tripMinutes, type TripStatus } from "./trip-utils";
import { useTripLoads } from "./use-trip-loads";

type Tab = "vehicles" | "trips";

interface TripRow {
  t: Trip;
  km: number;
  minutes: number;
  driverName: string;
  load: TripLoad;
}

interface VehicleRow {
  vehicleId: string;
  vehicle?: Vehicle;
  trips: number;
  driven: number;
  cancelled: number;
  inProgress: number;
  km: number;
  minutes: number;
  loadedKm: number;
  emptyKm: number;
}

const NO_LOAD: TripLoad = { state: "unknown", basis: "" };

/** Doc 5.4: for a selected vehicle and date range, how many trips and how many km. */
export function TripsPage() {
  const { range, site, now, rangeText, siteText } = useFilters();
  const nowMs = now.getTime();
  const trips = useTrips();
  const vehicles = useVehicles();
  const people = usePeople();
  const th = useThresholds();
  const [params, setParams] = useSearchParams();
  const vehicleFilter = params.get("vehicle") ?? "all";
  const openTrip = params.get("trip");
  const [tab, setTab] = useState<Tab>(params.get("vehicle") ? "trips" : "vehicles");
  const [driverFilter, setDriverFilter] = useState("all");
  const [status, setStatus] = useState<"all" | TripStatus>("all");
  const [loadFilter, setLoadFilter] = useState<"all" | LoadKind>("all");
  const loads = useTripLoads();

  const setParam = (key: string, value: string | null) =>
    setParams(
      (p) => {
        if (value) p.set(key, value);
        else p.delete(key);
        return p;
      },
      { replace: true },
    );
  const setVehicleFilter = (id: string) => setParam("vehicle", id === "all" ? null : id);

  const vehicleById = useMemo(() => new Map(vehicles.map((v) => [v.id, v])), [vehicles]);
  const personName = useMemo(() => new Map(people.map((p) => [p.id, p.name])), [people]);

  // Site + date range: the same set the Overview's Trips and Distance Travelled cards count.
  const inScope = useMemo(() => trips.filter((t) => inSite(t.siteId, site) && inRange(t.start, range)), [trips, site, range]);
  // + vehicle and driver: the tiles count statuses on this.
  const base = useMemo(
    () => inScope.filter((t) => (vehicleFilter === "all" || t.vehicleId === vehicleFilter) && (driverFilter === "all" || t.driverId === driverFilter)),
    [inScope, vehicleFilter, driverFilter],
  );
  // + status and load: what the tables show.
  const shown: TripRow[] = useMemo(
    () =>
      base
        .filter((t) => status === "all" || t.status === status)
        .map((t) => ({ t, km: kmSoFar(t, nowMs), minutes: tripMinutes(t, nowMs), driverName: t.driverId ? (personName.get(t.driverId) ?? t.driverId) : "–", load: loads.get(t.id) ?? NO_LOAD }))
        .filter((r) => loadFilter === "all" || (loadKind(r.load) === loadFilter && r.t.status !== "cancelled"))
        .sort((a, b) => b.t.start - a.t.start),
    [base, status, nowMs, personName, loads, loadFilter],
  );
  // Loaded out / loaded in / empty split of the trips run (not cancelled), before the load filter.
  // Each trip is in one bucket only, so out + in = every loaded trip.
  const loadSplit = useMemo(() => {
    const out = { out: { n: 0, km: 0, kg: 0 }, in: { n: 0, km: 0, kg: 0 }, empty: { n: 0, km: 0, kg: 0 }, unknown: { n: 0, km: 0, kg: 0 } };
    for (const t of base) {
      if (t.status === "cancelled" || (status !== "all" && t.status !== status)) continue;
      const load = loads.get(t.id) ?? NO_LOAD;
      const k = loadKind(load);
      out[k].n++;
      out[k].km += kmSoFar(t, nowMs);
      out[k].kg += load.netKg ?? 0;
    }
    return out;
  }, [base, status, loads, nowMs]);

  // Completed tickets in the same site and range that no trip here carries: vendor and outside trucks
  // (they have no trips), plus any Ardee ticket not tied to a trip. Tile + this = the Overview /
  // Weighbridge page's material out / in.
  const wb = useWeighbridge();
  const otherTrucks = useMemo(() => {
    const onTrips = new Set<string>();
    for (const t of inScope) {
      const id = t.status !== "cancelled" ? loads.get(t.id)?.ticketId : undefined;
      if (id) onTrips.add(id);
    }
    const out = { out: { n: 0, kg: 0 }, in: { n: 0, kg: 0 } };
    for (const w of wb.weighments) {
      if (w.status !== "completed" || onTrips.has(w.id) || !inSite(w.siteId, site) || !inRange(w.first.time, range)) continue;
      const k = w.direction === "outward" ? "out" : "in";
      out[k].n++;
      out[k].kg += w.netKg ?? 0;
    }
    return out;
  }, [wb.weighments, inScope, loads, site, range]);
  const otherText = (x: { n: number; kg: number }) => `${fmtNum(x.kg / 1000, 1)} t / ${fmtNum(x.n)} (Weighbridge page)`;

  const count = (s: TripStatus) => base.filter((t) => t.status === s).length;
  const totalKm = shown.reduce((s, r) => s + r.km, 0);
  const totalMin = shown.reduce((s, r) => s + r.minutes, 0);

  const byVehicle: VehicleRow[] = useMemo(() => {
    const by = new Map<string, VehicleRow>();
    for (const r of shown) {
      let row = by.get(r.t.vehicleId);
      if (!row) {
        row = { vehicleId: r.t.vehicleId, vehicle: vehicleById.get(r.t.vehicleId), trips: 0, driven: 0, cancelled: 0, inProgress: 0, km: 0, minutes: 0, loadedKm: 0, emptyKm: 0 };
        by.set(r.t.vehicleId, row);
      }
      row.trips++;
      if (r.t.status === "cancelled") row.cancelled++;
      else row.driven++;
      if (r.t.status === "in_progress") row.inProgress++;
      row.km += r.km;
      row.minutes += r.minutes;
      if (r.load.state === "loaded") row.loadedKm += r.km;
      if (r.load.state === "empty") row.emptyKm += r.km;
    }
    return [...by.values()].sort((a, b) => b.km - a.km);
  }, [shown, vehicleById]);

  // Filter options: the GPS-fitted Ardee vehicles in the site (only they have trips), and their drivers.
  const vehicleOptions = useMemo(() => {
    const ids = vehicles.filter((v) => v.ownership === "ardee" && v.fitment === "fitted" && inSite(v.homeSiteId, site)).map((v) => v.id);
    if (vehicleFilter !== "all" && !ids.includes(vehicleFilter)) ids.push(vehicleFilter);
    return [{ value: "all", label: "All vehicles" }, ...ids.sort().map((id) => ({ value: id, label: formatPlate(id) }))];
  }, [vehicles, site, vehicleFilter]);
  const driverOptions = useMemo(() => {
    const ids = [...new Set(inScope.filter((t) => vehicleFilter === "all" || t.vehicleId === vehicleFilter).flatMap((t) => (t.driverId ? [t.driverId] : [])))];
    if (driverFilter !== "all" && !ids.includes(driverFilter)) ids.push(driverFilter);
    return [{ value: "all", label: "All drivers" }, ...ids.map((id) => ({ value: id, label: personName.get(id) ?? id })).sort((a, b) => a.label.localeCompare(b.label))];
  }, [inScope, vehicleFilter, driverFilter, personName]);

  const selectVehicle = (id: string) => {
    setVehicleFilter(id);
    setTab("trips");
  };
  const filtered = vehicleFilter !== "all" || driverFilter !== "all" || status !== "all" || loadFilter !== "all";
  const clearFilters = () => {
    setVehicleFilter("all");
    setDriverFilter("all");
    setStatus("all");
    setLoadFilter("all");
  };
  const toggleLoad = (s: LoadKind) => {
    setLoadFilter((cur) => (cur === s ? "all" : s));
    setTab("trips");
  };

  const vehicleColumns: Column<VehicleRow>[] = [
    {
      key: "v",
      header: "Vehicle",
      cell: (r) => (
        <div>
          <PlateText plate={r.vehicleId} />
          {r.vehicle && <div className="text-muted-foreground mt-0.5 text-xs">{r.vehicle.category} · {r.vehicle.model}</div>}
        </div>
      ),
    },
    { key: "site", header: "Site", cell: (r) => (r.vehicle ? getSite(r.vehicle.homeSiteId).name : "–") },
    { key: "n", header: "Trips", numeric: true, cell: (r) => fmtNum(r.trips) },
    { key: "c", header: "Cancelled", numeric: true, cell: (r) => (r.cancelled ? fmtNum(r.cancelled) : "–") },
    { key: "km", header: "Total km", numeric: true, cell: (r) => <span className="font-semibold">{fmtKm(r.km)}</span> },
    { key: "lkm", header: "Loaded km", numeric: true, cell: (r) => (r.loadedKm ? fmtKm(r.loadedKm) : "–") },
    { key: "ekm", header: "Empty km", numeric: true, cell: (r) => (r.emptyKm ? fmtKm(r.emptyKm) : "–") },
    { key: "avg", header: "Avg km / trip", numeric: true, cell: (r) => (r.driven ? fmtKm(r.km / r.driven) : "–") },
    { key: "dur", header: "Total duration", numeric: true, cell: (r) => (r.driven ? fmtDuration(r.minutes) : "–") },
    { key: "avgdur", header: "Avg duration", numeric: true, cell: (r) => (r.driven ? fmtDuration(r.minutes / r.driven) : "–") },
    {
      key: "act",
      header: <span className="sr-only">Action</span>,
      cell: (r) => (
        <Button variant="ghost" size="sm" onClick={(e) => (e.stopPropagation(), selectVehicle(r.vehicleId))}>
          Trips
        </Button>
      ),
    },
  ];

  const tripColumns: Column<TripRow>[] = [
    { key: "id", header: "Trip ID", cell: (r) => <span className="font-mono text-xs whitespace-nowrap">{r.t.id}</span> },
    { key: "v", header: "Vehicle", cell: (r) => <PlateText plate={r.t.vehicleId} /> },
    { key: "d", header: "Driver", cell: (r) => <span className="whitespace-nowrap">{r.driverName}</span> },
    { key: "s", header: "Start", cell: (r) => <span className="whitespace-nowrap tabular-nums">{fmtWhen(r.t.start, nowMs)}</span> },
    {
      key: "e",
      header: "End",
      cell: (r) => <span className={cn("whitespace-nowrap tabular-nums", r.t.status === "in_progress" && "text-muted-foreground")}>{r.t.status === "in_progress" ? `exp. ${fmtWhen(r.t.end, nowMs)}` : fmtWhen(r.t.end, nowMs)}</span>,
    },
    {
      key: "route",
      header: "From → to",
      cell: (r) => (
        <span className="text-xs">
          {r.t.from.label} → {r.t.to.label}
        </span>
      ),
    },
    {
      key: "load",
      header: "Load",
      cell: (r) =>
        r.t.status === "cancelled" ? (
          <span className="text-muted-foreground">–</span>
        ) : (
          <div title={r.load.basis}>
            <Pill tone={KIND_TONE[loadKind(r.load)]}>{KIND_LABEL[loadKind(r.load)]}</Pill>
            {r.load.state === "loaded" && r.load.netKg !== undefined && <div className="text-muted-foreground mt-0.5 text-xs whitespace-nowrap tabular-nums">{fmtNum(r.load.netKg)} kg</div>}
          </div>
        ),
    },
    { key: "km", header: "Distance", numeric: true, cell: (r) => fmtKm(r.km) },
    { key: "dur", header: "Duration", numeric: true, cell: (r) => (r.t.status === "cancelled" ? "–" : fmtDuration(r.minutes)) },
    {
      key: "spd",
      header: "Max speed",
      numeric: true,
      cell: (r) =>
        r.t.status === "cancelled" ? (
          "–"
        ) : r.t.maxSpeedKmh > th.overspeedKmh ? (
          <span className="text-status-danger inline-flex items-center gap-1.5 font-semibold whitespace-nowrap" title={`Above the ${th.overspeedKmh} km/h limit`}>
            {r.t.maxSpeedKmh} km/h <Pill tone="danger">Overspeed</Pill>
          </span>
        ) : (
          `${r.t.maxSpeedKmh} km/h`
        ),
    },
    { key: "st", header: "Status", cell: (r) => <Pill tone={TRIP_STATUS_TONE[r.t.status]}>{TRIP_STATUS_LABEL[r.t.status]}</Pill> },
  ];

  const exportCsv = () => {
    const meta = [
      `Trips · ${siteText} · ${rangeText}`,
      `Filters: vehicle ${vehicleFilter === "all" ? "all" : formatPlate(vehicleFilter)}; driver ${driverFilter === "all" ? "all" : (personName.get(driverFilter) ?? driverFilter)}; status ${status === "all" ? "all" : TRIP_STATUS_LABEL[status]}; load ${loadFilter === "all" ? "all" : KIND_LABEL[loadFilter]}`,
      `Total: ${shown.length} trips, ${Math.round(totalKm * 10) / 10} km`,
    ];
    if (tab === "vehicles") {
      const cols: CsvColumn<VehicleRow>[] = [
        { header: "Vehicle", value: (r) => formatPlate(r.vehicleId) },
        { header: "Type", value: (r) => r.vehicle?.category },
        { header: "Site", value: (r) => (r.vehicle ? getSite(r.vehicle.homeSiteId).name : "") },
        { header: "Trips", value: (r) => r.trips },
        { header: "Cancelled", value: (r) => r.cancelled },
        { header: "Total km", value: (r) => Math.round(r.km * 10) / 10 },
        { header: "Avg km per trip", value: (r) => (r.driven ? Math.round((r.km / r.driven) * 10) / 10 : "") },
        { header: "Total duration (min)", value: (r) => Math.round(r.minutes) },
        { header: "Avg duration (min)", value: (r) => (r.driven ? Math.round(r.minutes / r.driven) : "") },
        { header: "Loaded km", value: (r) => Math.round(r.loadedKm * 10) / 10 },
        { header: "Empty km", value: (r) => Math.round(r.emptyKm * 10) / 10 },
      ];
      downloadCsv(csvName("trips-by-vehicle"), toCsv(cols, byVehicle, meta));
    } else {
      const cols: CsvColumn<TripRow>[] = [
        { header: "Trip ID", value: (r) => r.t.id },
        { header: "Vehicle", value: (r) => formatPlate(r.t.vehicleId) },
        { header: "Driver", value: (r) => r.driverName },
        { header: "Site", value: (r) => getSite(r.t.siteId).name },
        { header: "Start", value: (r) => fmtDateTime(r.t.start) },
        { header: "End", value: (r) => (r.t.status === "in_progress" ? `${fmtDateTime(r.t.end)} (expected)` : fmtDateTime(r.t.end)) },
        { header: "From", value: (r) => r.t.from.label },
        { header: "To", value: (r) => r.t.to.label },
        { header: "Distance (km)", value: (r) => r.km },
        { header: "Duration (min)", value: (r) => Math.round(r.minutes) },
        { header: "Max speed (km/h)", value: (r) => (r.t.status === "cancelled" ? "" : r.t.maxSpeedKmh) },
        { header: "Overspeed", value: (r) => (r.t.status !== "cancelled" && r.t.maxSpeedKmh > th.overspeedKmh ? "Yes" : "") },
        { header: "Status", value: (r) => TRIP_STATUS_LABEL[r.t.status] },
        { header: "Load", value: (r) => (r.t.status === "cancelled" ? "" : KIND_LABEL[loadKind(r.load)]) },
        { header: "Net load (kg)", value: (r) => (r.load.state === "loaded" ? r.load.netKg : "") },
        { header: "Material", value: (r) => (r.load.state === "loaded" ? r.load.material : "") },
        { header: "Weighbridge ticket", value: (r) => r.load.ticketId },
        { header: "Load basis", value: (r) => r.load.basis },
      ];
      downloadCsv(csvName("trips"), toCsv(cols, shown, meta));
    }
  };

  const toggleStatus = (s: TripStatus) => {
    setStatus((cur) => (cur === s ? "all" : s));
    setTab("trips");
  };

  return (
    <>
      <PageHeader
        page="trips"
        actions={
          <Button variant="outline" size="sm" onClick={exportCsv}>
            <Download className="size-4" aria-hidden /> Export CSV
          </Button>
        }
      />
      <div className="space-y-4 p-6">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
          <StatCard label="Trips run" value={fmtNum(base.length - count("cancelled"))} sub={vehicleFilter !== "all" ? formatPlate(vehicleFilter) : `${new Set(base.map((t) => t.vehicleId)).size} vehicles`} hint="Trips that started in the selected range, by GPS-fitted Ardee vehicles (the only ones that record trips). Cancelled trips aren't counted." active={status === "all" && tab === "trips"} onClick={() => (setStatus("all"), setTab("trips"))} />
          <StatCard label="Completed" value={fmtNum(count("completed"))} hint="Reached their destination." tone="success" active={status === "completed"} onClick={() => toggleStatus("completed")} />
          <StatCard label="In progress" value={fmtNum(count("in_progress"))} hint="On the road now; their km so far is counted." tone="info" active={status === "in_progress"} onClick={() => toggleStatus("in_progress")} />
          <StatCard label="Cancelled" value={fmtNum(count("cancelled"))} hint="Never left: not counted in trips or km." active={status === "cancelled"} onClick={() => toggleStatus("cancelled")} />
          <StatCard
            label="Total distance"
            value={fmtKm(totalKm)}
            sub={`${fmtDuration(totalMin)} driving`}
            hint="Km driven so far: whole trips once done, the part driven for trips in progress. Sum of the rows below; equals the Overview's Distance Travelled."
            onClick={() => setTab("vehicles")}
            active={tab === "vehicles"}
          />
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard
            label="Total weight (loaded trips)"
            value={<WeightPerTrips kg={loadSplit.out.kg + loadSplit.in.kg} trips={loadSplit.out.n + loadSplit.in.n} />}
            sub={fmtKm(loadSplit.out.km + loadSplit.in.km)}
            hint={`Loaded out + loaded in, from weighbridge tickets at Units 1, 2 and 5. Ardee GPS trucks only. Vendor & outside trucks: ${otherText({ n: otherTrucks.out.n + otherTrucks.in.n, kg: otherTrucks.out.kg + otherTrucks.in.kg })}.`}
          />
          <StatCard
            label="Products dispatched (loaded out)"
            value={<WeightPerTrips kg={loadSplit.out.kg} trips={loadSplit.out.n} />}
            sub={fmtKm(loadSplit.out.km)}
            hint={`Ardee GPS trucks that left a hub loaded. Vendor & outside trucks: ${otherText(otherTrucks.out)}.`}
            tone="success"
            active={loadFilter === "out"}
            onClick={() => toggleLoad("out")}
          />
          <StatCard
            label="Material received (loaded in)"
            value={<WeightPerTrips kg={loadSplit.in.kg} trips={loadSplit.in.n} />}
            sub={fmtKm(loadSplit.in.km)}
            hint={`Ardee GPS trucks that arrived loaded and were unloaded. Vendor & outside trucks: ${otherText(otherTrucks.in)}.`}
            tone="info"
            active={loadFilter === "in"}
            onClick={() => toggleLoad("in")}
          />
          <StatCard
            label="Empty runs"
            value={fmtNum(loadSplit.empty.n)}
            sub={fmtKm(loadSplit.empty.km)}
            hint={`Trips at a weighbridge unit with no loading or unloading ticket: going to collect, or back after a delivery. ${fmtNum(loadSplit.unknown.n)} ${loadSplit.unknown.n === 1 ? "trip" : "trips"} elsewhere (or still on the way) are Not weighed.`}
            tone="warning"
            active={loadFilter === "empty"}
            onClick={() => toggleLoad("empty")}
          />
        </div>

        <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)}>
          <div className="flex flex-wrap items-center gap-2">
            <TabsList>
              <TabsTrigger value="vehicles">By vehicle ({byVehicle.length})</TabsTrigger>
              <TabsTrigger value="trips">Trips ({shown.length})</TabsTrigger>
            </TabsList>
            <FilterBar>
              <FilterSelect label="Vehicle" value={vehicleFilter} onChange={setVehicleFilter} options={vehicleOptions} />
              <FilterSelect label="Driver" value={driverFilter} onChange={setDriverFilter} options={driverOptions} />
              <FilterSelect
                label="Status"
                value={status}
                onChange={setStatus}
                options={[
                  { value: "all", label: "All" },
                  { value: "completed", label: "Completed" },
                  { value: "in_progress", label: "In progress" },
                  { value: "cancelled", label: "Cancelled" },
                ]}
              />
              <FilterSelect
                label="Load"
                value={loadFilter}
                onChange={setLoadFilter}
                options={[
                  { value: "all", label: "All" },
                  { value: "out", label: "Loaded out" },
                  { value: "in", label: "Loaded in" },
                  { value: "empty", label: "Empty" },
                  { value: "unknown", label: "Not weighed" },
                ]}
              />
              {filtered && (
                <Button variant="ghost" size="sm" onClick={clearFilters}>
                  <X className="size-3.5" aria-hidden /> Clear
                </Button>
              )}
            </FilterBar>
          </div>
          <TabsContent value="vehicles" className="mt-3 space-y-2">
            <SimpleTable columns={vehicleColumns} rows={byVehicle} rowKey={(r) => r.vehicleId} onRowClick={(r) => selectVehicle(r.vehicleId)} selectedKey={vehicleFilter} empty="No trips for these filters." />
            <p className="text-muted-foreground text-xs">
              Total: {fmtNum(shown.length)} trips · {fmtKm(totalKm)} · {fmtDuration(totalMin)} driving, across {byVehicle.length} vehicles. Averages leave out cancelled trips. Select a vehicle to see its trips.
            </p>
          </TabsContent>
          <TabsContent value="trips" className="mt-3 space-y-2">
            <SimpleTable columns={tripColumns} rows={shown} rowKey={(r) => r.t.id} onRowClick={(r) => setParam("trip", r.t.id)} selectedKey={openTrip ?? undefined} empty="No trips for these filters." />
            <p className="text-muted-foreground text-xs">
              {fmtNum(shown.length)} trips · {fmtKm(totalKm)}. Max speed above {th.overspeedKmh} km/h (set in Configuration) is flagged as overspeed.
            </p>
          </TabsContent>
        </Tabs>
      </div>
      <TripSheet tripId={openTrip} onClose={() => setParam("trip", null)} />
    </>
  );
}

/** "37.6 t / 6 trips" */
function WeightPerTrips({ kg, trips }: { kg: number; trips: number }) {
  return (
    <>
      {fmtNum(kg / 1000, 1)} t
      <span className="text-muted-foreground text-base font-medium">
        {" "}
        / {fmtNum(trips)} {trips === 1 ? "trip" : "trips"}
      </span>
    </>
  );
}
