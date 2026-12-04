import { useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import { startOfDay } from "date-fns";
import { Download } from "lucide-react";
import { Pill, SignalStatusBadge } from "@/components/common/badges";
import { FilterBar, FilterSelect } from "@/components/common/filters";
import { PlateText } from "@/components/common/plate";
import { SimpleTable, type Column } from "@/components/common/simple-table";
import { StatCard } from "@/components/common/stat-card";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { getSite } from "@/config/sites";
import { levelAt } from "@/data/fuel";
import { formatPlate } from "@/data/plates";
import type { FuelEvent, FuelEventType, Vehicle } from "@/data/types";
import { csvName, downloadCsv, toCsv, type CsvColumn } from "@/lib/csv";
import { fmtDateTime, fmtL, fmtNum, fmtWhen } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useFilters } from "@/store/filters";
import { inRange, inSite, useDevices, useFuelData, useFuelDays, useFuelEvents, useSignals, useThresholds, useVehicles } from "@/store/selectors";
import { BunkStockTab } from "./bunk-stock/bunk-stock-tab";
import { EVENT_META } from "./fuel-level-chart";
import { FuelHistorySheet } from "./fuel-history-sheet";

type Tab = "vehicles" | "events" | "consumption" | "bunks";

interface VehicleRow {
  v: Vehicle;
  tankL: number;
  level: number;
  pct: number;
  online: boolean;
  lastReading: number;
  usedToday: number;
}

interface ConsumptionRow {
  v: Vehicle;
  km: number;
  consumed: number;
  refuelled: number;
  dropped: number;
  heavyDays: number;
}

const SIGNAL_ID: Record<FuelEventType, string> = { refuel: "fuel.refuel", drop: "fuel.drop", low_fuel: "fuel.low" };

/** Doc 5.8. */
export function FuelPage() {
  const { range, site, now, rangeText, siteText } = useFilters();
  const nowMs = now.getTime();
  const vehicles = useVehicles();
  const devices = useDevices();
  const fuel = useFuelData();
  const events = useFuelEvents();
  const days = useFuelDays();
  const signals = useSignals();
  const th = useThresholds();
  const [params, setParams] = useSearchParams();
  const [tab, setTab] = useState<Tab>((params.get("tab") as Tab) ?? "vehicles");
  const [type, setType] = useState<"all" | FuelEventType>("all");
  const [vehicleFilter, setVehicleFilter] = useState<string>("all");

  const inScope = useMemo(() => vehicles.filter((v) => inSite(v.homeSiteId, site)), [vehicles, site]);
  const withSensor = useMemo(() => inScope.filter((v) => v.fuelSensorId && fuel.byVehicle.has(v.id)), [inScope, fuel]);
  const sensorStatus = useMemo(() => new Map(devices.filter((d) => d.type === "fuel_sensor").map((d) => [d.vehicleId, d.status])), [devices]);
  const online = withSensor.filter((v) => sensorStatus.get(v.id) === "online").length;
  const today = startOfDay(now).getTime();
  const dayFrom = startOfDay(range.from).getTime();

  const scopedEvents = useMemo(
    () => events.filter((e) => inSite(e.siteId, site) && inRange(e.time, range) && (vehicleFilter === "all" || e.vehicleId === vehicleFilter)),
    [events, site, range, vehicleFilter],
  );
  const shownEvents = type === "all" ? scopedEvents : scopedEvents.filter((e) => e.type === type);
  const sum = (t: FuelEventType) => scopedEvents.filter((e) => e.type === t);
  const signalStatus = useMemo(() => new Map(signals.filter((s) => s.category === "fuel").map((s) => [s.id, s.status])), [signals]);

  const vehicleRows: VehicleRow[] = useMemo(
    () =>
      withSensor.map((v) => {
        const f = fuel.byVehicle.get(v.id)!;
        const level = levelAt(f.points, f.reportingUntil);
        const usedToday = days.find((d) => d.vehicleId === v.id && d.dayStart === today)?.consumedL ?? 0;
        return { v, tankL: f.tankL, level, pct: Math.round((level / f.tankL) * 100), online: sensorStatus.get(v.id) === "online", lastReading: f.reportingUntil, usedToday };
      }).sort((a, b) => a.pct - b.pct),
    [withSensor, fuel, days, today, sensorStatus],
  );

  const consumption: ConsumptionRow[] = useMemo(() => {
    const ids = new Set(withSensor.map((v) => v.id));
    const by = new Map<string, ConsumptionRow>();
    for (const d of days) {
      if (!ids.has(d.vehicleId) || d.dayStart < dayFrom || d.dayStart > range.to.getTime()) continue;
      if (vehicleFilter !== "all" && d.vehicleId !== vehicleFilter) continue;
      let row = by.get(d.vehicleId);
      if (!row) {
        row = { v: withSensor.find((v) => v.id === d.vehicleId)!, km: 0, consumed: 0, refuelled: 0, dropped: 0, heavyDays: 0 };
        by.set(d.vehicleId, row);
      }
      row.km += d.km;
      row.consumed += d.consumedL;
      row.refuelled += d.refuelledL;
      row.dropped += d.droppedL;
      if (d.abnormal) row.heavyDays++;
    }
    return [...by.values()].sort((a, b) => b.consumed - a.consumed);
  }, [days, withSensor, dayFrom, range, vehicleFilter]);
  const totalConsumed = consumption.reduce((s, r) => s + r.consumed, 0);
  const totalKm = consumption.reduce((s, r) => s + r.km, 0);

  const openVehicle = params.get("vehicle");
  const setOpenVehicle = (id: string | null) =>
    setParams(
      (p) => {
        if (id) p.set("vehicle", id);
        else p.delete("vehicle");
        return p;
      },
      { replace: true },
    );

  const vehicleColumns: Column<VehicleRow>[] = [
    {
      key: "v",
      header: "Vehicle",
      cell: (r) => (
        <div>
          <PlateText plate={r.v.id} />
          <div className="text-muted-foreground mt-0.5 text-xs">{r.v.model}</div>
        </div>
      ),
    },
    { key: "site", header: "Site", cell: (r) => getSite(r.v.homeSiteId).name },
    { key: "level", header: "Level", numeric: true, cell: (r) => fmtL(r.level) },
    {
      key: "pct",
      header: "% of tank",
      cell: (r) => (
        <div className="flex items-center gap-2">
          <div className="bg-muted h-2 w-24 overflow-hidden rounded-full" role="meter" aria-valuenow={r.pct} aria-valuemin={0} aria-valuemax={100} aria-label="Fuel level">
            <div
              className={cn("h-full rounded-full", r.pct < th.lowFuelPct ? "bg-status-danger" : r.pct < 30 ? "bg-status-warning" : "bg-[var(--chart-1)]")}
              style={{ width: `${Math.min(100, r.pct)}%` }}
            />
          </div>
          <span className="w-10 text-right text-xs tabular-nums">{r.pct}%</span>
          {r.pct < th.lowFuelPct && <Pill tone="danger">Low</Pill>}
        </div>
      ),
    },
    { key: "tank", header: "Tank", numeric: true, cell: (r) => fmtL(r.tankL) },
    { key: "sensor", header: "Sensor", cell: (r) => <Pill tone={r.online ? "success" : "danger"}>{r.online ? "Online" : "Offline"}</Pill> },
    { key: "last", header: "Last reading", cell: (r) => <span className="whitespace-nowrap">{fmtWhen(r.lastReading, nowMs)}</span> },
    { key: "today", header: "Used today", numeric: true, cell: (r) => fmtL(r.usedToday) },
    {
      key: "act",
      header: <span className="sr-only">Action</span>,
      cell: (r) => (
        <Button variant="ghost" size="sm" onClick={(e) => (e.stopPropagation(), setOpenVehicle(r.v.id))}>
          History
        </Button>
      ),
    },
  ];

  const eventColumns: Column<FuelEvent>[] = [
    { key: "t", header: "Time", cell: (e) => <span className="whitespace-nowrap tabular-nums">{fmtWhen(e.time, nowMs)}</span> },
    { key: "v", header: "Vehicle", cell: (e) => <PlateText plate={e.vehicleId} /> },
    { key: "site", header: "Site", cell: (e) => getSite(e.siteId).name },
    {
      key: "type",
      header: "Event",
      cell: (e) => (
        <Pill tone={e.type === "refuel" ? "success" : e.type === "drop" ? "danger" : "warning"}>
          {e.type === "drop" ? "Fuel drop — review needed" : EVENT_META[e.type].label}
        </Pill>
      ),
    },
    { key: "lv", header: "Before → after", cell: (e) => (e.type === "low_fuel" ? <span className="text-muted-foreground">below {th.lowFuelPct}%</span> : <span className="tabular-nums whitespace-nowrap">{fmtNum(e.beforeL, 1)} → {fmtNum(e.afterL, 1)} L</span>) },
    { key: "amt", header: "Quantity", numeric: true, cell: (e) => (e.type === "low_fuel" ? "–" : `${e.type === "refuel" ? "+" : "−"}${fmtNum(e.amountL, 1)} L`) },
    { key: "dur", header: "Duration", numeric: true, cell: (e) => (e.durationMin ? `${e.durationMin} min` : "–") },
    { key: "ign", header: "Ignition / vehicle", cell: (e) => <span className="text-xs whitespace-nowrap">{e.ignition === "on" ? "On" : "Off"} · {e.vehicleState === "moving" ? "Moving" : "Parked"}</span> },
    { key: "loc", header: "Location", cell: (e) => <span className="text-xs">{e.location}</span> },
    {
      key: "alert",
      header: "Alert",
      cell: (e) => {
        const st = signalStatus.get(`${SIGNAL_ID[e.type]}:${e.id}`);
        return st ? <SignalStatusBadge status={st} /> : null;
      },
    },
  ];

  const consumptionColumns: Column<ConsumptionRow>[] = [
    { key: "v", header: "Vehicle", cell: (r) => <PlateText plate={r.v.id} /> },
    { key: "cat", header: "Type", cell: (r) => r.v.category },
    { key: "site", header: "Site", cell: (r) => getSite(r.v.homeSiteId).name },
    { key: "km", header: "Distance", numeric: true, cell: (r) => `${fmtNum(r.km)} km` },
    { key: "l", header: "Consumed", numeric: true, cell: (r) => fmtL(r.consumed) },
    { key: "l100", header: "L / 100 km", numeric: true, cell: (r) => (r.km > 0 ? fmtNum((r.consumed / r.km) * 100, 1) : "–") },
    { key: "kml", header: "km / L", numeric: true, cell: (r) => (r.consumed > 0 ? fmtNum(r.km / r.consumed, 2) : "–") },
    { key: "ref", header: "Refuelled", numeric: true, cell: (r) => fmtL(r.refuelled) },
    { key: "drop", header: "Dropped", numeric: true, cell: (r) => (r.dropped ? <span className="text-status-danger">{fmtL(r.dropped)}</span> : "–") },
    { key: "heavy", header: "Heavy-use days", numeric: true, cell: (r) => r.heavyDays || "–" },
  ];

  const exportCsv = () => {
    const meta = [`Fuel & Energy · ${siteText} · ${rangeText}`];
    if (tab === "events") {
      const cols: CsvColumn<FuelEvent>[] = [
        { header: "Time", value: (e) => fmtDateTime(e.time) },
        { header: "Vehicle", value: (e) => formatPlate(e.vehicleId) },
        { header: "Site", value: (e) => getSite(e.siteId).name },
        { header: "Event", value: (e) => (e.type === "drop" ? "Fuel drop (review needed)" : EVENT_META[e.type].label) },
        { header: "Before (L)", value: (e) => e.beforeL },
        { header: "After (L)", value: (e) => e.afterL },
        { header: "Quantity (L)", value: (e) => (e.type === "low_fuel" ? "" : e.amountL) },
        { header: "Duration (min)", value: (e) => e.durationMin || "" },
        { header: "Ignition", value: (e) => e.ignition },
        { header: "Vehicle state", value: (e) => e.vehicleState },
        { header: "Location", value: (e) => e.location },
      ];
      downloadCsv(csvName("fuel-events"), toCsv(cols, shownEvents, meta));
    } else if (tab === "consumption") {
      const cols: CsvColumn<ConsumptionRow>[] = [
        { header: "Vehicle", value: (r) => formatPlate(r.v.id) },
        { header: "Type", value: (r) => r.v.category },
        { header: "Site", value: (r) => getSite(r.v.homeSiteId).name },
        { header: "Distance (km)", value: (r) => Math.round(r.km * 10) / 10 },
        { header: "Consumed (L)", value: (r) => Math.round(r.consumed * 10) / 10 },
        { header: "L/100 km", value: (r) => (r.km > 0 ? Math.round((r.consumed / r.km) * 1000) / 10 : "") },
        { header: "Refuelled (L)", value: (r) => Math.round(r.refuelled * 10) / 10 },
        { header: "Dropped (L)", value: (r) => Math.round(r.dropped * 10) / 10 },
        { header: "Heavy-use days", value: (r) => r.heavyDays },
      ];
      downloadCsv(csvName("fuel-consumption"), toCsv(cols, consumption, meta));
    } else {
      const cols: CsvColumn<VehicleRow>[] = [
        { header: "Vehicle", value: (r) => formatPlate(r.v.id) },
        { header: "Site", value: (r) => getSite(r.v.homeSiteId).name },
        { header: "Level (L)", value: (r) => Math.round(r.level * 10) / 10 },
        { header: "Level (%)", value: (r) => r.pct },
        { header: "Tank (L)", value: (r) => r.tankL },
        { header: "Sensor", value: (r) => (r.online ? "Online" : "Offline") },
        { header: "Last reading", value: (r) => fmtDateTime(r.lastReading) },
        { header: "Used today (L)", value: (r) => Math.round(r.usedToday * 10) / 10 },
      ];
      downloadCsv(csvName("fuel-levels"), toCsv(cols, vehicleRows, meta));
    }
  };

  const vehicleOptions = [{ value: "all", label: "All vehicles" }, ...withSensor.map((v) => ({ value: v.id, label: formatPlate(v.id) }))];
  const noSensor = inScope.filter((v) => !v.fuelSensorId);

  return (
    <>
      <PageHeader
        page="fuel-energy"
        actions={
          // Fuel storage has its own ledger CSV.
          tab === "bunks" ? undefined : (
            <Button variant="outline" size="sm" onClick={exportCsv}>
              <Download className="size-4" aria-hidden /> Export CSV
            </Button>
          )
        }
      />
      <div className="space-y-4 p-6">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-8">
          <StatCard label="Fuel sensors" value={withSensor.length} hint="Vehicles in the site filter with a fuel sensor fitted." />
          <StatCard label="Sensors online" value={online} hint="Fuel sensors reporting right now." tone="success" />
          <StatCard label="Sensors offline" value={withSensor.length - online} hint="Fuel sensors not reporting right now." tone={withSensor.length - online > 0 ? "danger" : "neutral"} />
          <StatCard label="No fuel sensor" value={noSensor.length} sub={`of ${inScope.length} vehicles`} hint="Vehicles in the site filter with no fuel sensor. Their fuel use is not tracked here." />
          <StatCard label="Refuels" value={sum("refuel").length} sub={fmtL(sum("refuel").reduce((s, e) => s + e.amountL, 0))} hint="Refuels the fuel sensors saw in the range. Sample sensor readings." tone="success" active={type === "refuel" && tab === "events"} onClick={() => (setType("refuel"), setTab("events"))} />
          <StatCard label="Drops to review" value={sum("drop").length} sub={fmtL(sum("drop").reduce((s, e) => s + e.amountL, 0))} hint="Sudden falls in tank level in the range, flagged as review needed. Not confirmed until checked with the driver and the fuel register." tone={sum("drop").length ? "danger" : "neutral"} active={type === "drop" && tab === "events"} onClick={() => (setType("drop"), setTab("events"))} />
          <StatCard label="Low fuel" value={sum("low_fuel").length} hint="Low-fuel alerts in the range." tone={sum("low_fuel").length ? "warning" : "neutral"} active={type === "low_fuel" && tab === "events"} onClick={() => (setType("low_fuel"), setTab("events"))} />
          <StatCard label="Consumed" value={fmtL(totalConsumed)} sub={totalKm > 0 ? `${fmtNum((totalConsumed / totalKm) * 100, 1)} L / 100 km` : "–"} hint="Fuel used by the fuel-sensor vehicles over the range's days. Same as Fuel Consumed on the Overview." onClick={() => setTab("consumption")} active={tab === "consumption"} />
        </div>

        <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)}>
          <div className="flex flex-wrap items-center gap-2">
            <TabsList>
              <TabsTrigger value="vehicles">Vehicles</TabsTrigger>
              <TabsTrigger value="events">Events ({scopedEvents.length})</TabsTrigger>
              <TabsTrigger value="consumption">Consumption</TabsTrigger>
              <TabsTrigger value="bunks">Fuel storage</TabsTrigger>
            </TabsList>
            <FilterBar>
              {tab === "events" && (
                <FilterSelect
                  label="Event"
                  value={type}
                  onChange={setType}
                  options={[
                    { value: "all", label: "All" },
                    { value: "refuel", label: "Refuel" },
                    { value: "drop", label: "Drop" },
                    { value: "low_fuel", label: "Low fuel" },
                  ]}
                />
              )}
              {tab !== "vehicles" && tab !== "bunks" && <FilterSelect label="Vehicle" value={vehicleFilter} onChange={setVehicleFilter} options={vehicleOptions} />}
            </FilterBar>
          </div>
          <TabsContent value="vehicles" className="mt-3 space-y-3">
            <SimpleTable columns={vehicleColumns} rows={vehicleRows} rowKey={(r) => r.v.id} onRowClick={(r) => setOpenVehicle(r.v.id)} />
            {noSensor.length > 0 && (
              <p className="text-muted-foreground text-xs">
                <span className="font-medium">No fuel sensor ({noSensor.length}):</span> {noSensor.map((v) => formatPlate(v.id)).join(", ")}.
              </p>
            )}
          </TabsContent>
          <TabsContent value="events" className="mt-3">
            <SimpleTable columns={eventColumns} rows={shownEvents} rowKey={(e) => e.id} onRowClick={(e) => setOpenVehicle(e.vehicleId)} empty="No fuel events for these filters." />
          </TabsContent>
          <TabsContent value="consumption" className="mt-3 space-y-2">
            <SimpleTable columns={consumptionColumns} rows={consumption} rowKey={(r) => r.v.id} onRowClick={(r) => setOpenVehicle(r.v.id)} />
            <p className="text-muted-foreground text-xs">Distance comes from the trip records, litres from the fuel sensor. Heavy-use days are well above the vehicle's usual consumption.</p>
          </TabsContent>
          <TabsContent value="bunks" className="mt-3">
            <BunkStockTab />
          </TabsContent>
        </Tabs>
      </div>
      <FuelHistorySheet vehicleId={openVehicle} onClose={() => setOpenVehicle(null)} />
    </>
  );
}
