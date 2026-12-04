import { useMemo, useState, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { ArrowLeft, ExternalLink, Info, MapPinOff, Pencil, Trash2 } from "lucide-react";
import { Pill, SeverityBadge, SignalStatusBadge } from "@/components/common/badges";
import { useCanDelete } from "@/components/common/confirm-delete";
import { PlateText } from "@/components/common/plate";
import { SimpleTable, type Column } from "@/components/common/simple-table";
import { StatCard } from "@/components/common/stat-card";
import { Button } from "@/components/ui/button";
import { getSite } from "@/config/sites";
import { levelAt } from "@/data/fuel";
import { formatPlate, normalizePlate } from "@/data/plates";
import { kmSoFar } from "@/data/trips";
import type { Device, FuelEvent, Trip } from "@/data/types";
import { CLASS_LABEL, EXCEPTION_LABEL, type WeighmentView } from "@/data/weighbridge";
import { fmtAgo, fmtDuration, fmtKg, fmtKm, fmtL, fmtNum, fmtWhen, pct } from "@/lib/format";
import { tripRoute, vehiclePosition } from "@/map/geometry";
import { RouteMap, type RouteLine, type RoutePin } from "@/map/route-map";
import { STATUS_HEX, STATUS_LABEL, STATUS_TONE } from "@/map/status";
import { useFilters } from "@/store/filters";
import {
  inRange,
  inSite,
  useDevices,
  useFuelData,
  useFuelDays,
  useFuelEvents,
  useGeneratedAt,
  usePeople,
  useSignals,
  useThresholds,
  useTrips,
  useVehicles,
  useVendors,
  useWeighbridge,
  type SignalRow,
} from "@/store/selectors";
import { DeleteVehicleDialog } from "./delete-vehicle-dialog";
import { PartsIssued } from "./vehicle-parts";
import { VehicleFormDialog } from "./vehicle-form-dialog";
import { FITMENT_LABEL, FUEL_LABEL, FUEL_TONE, GPS_LABEL, GPS_TONE, buildRows, ownershipText } from "./vehicle-meta";

const TRIP_STATUS: Record<Trip["status"], { label: string; tone: "success" | "info" | "neutral" }> = {
  completed: { label: "Completed", tone: "success" },
  in_progress: { label: "In progress", tone: "info" },
  cancelled: { label: "Cancelled", tone: "neutral" },
};

const FUEL_EVENT: Record<FuelEvent["type"], { label: string; tone: "success" | "danger" | "warning" }> = {
  refuel: { label: "Refuel", tone: "success" },
  drop: { label: "Fuel drop — review needed", tone: "danger" },
  low_fuel: { label: "Low fuel", tone: "warning" },
};

const DEVICE_NAME: Partial<Record<Device["type"], string>> = { gps_tracker: "GPS tracker", fuel_sensor: "Fuel sensor" };

/** Doc 5.2 vehicle detail: summary, devices, location, trips, distance, fuel, signals, weighbridge. */
export function VehicleDetail() {
  const { vehicleId = "" } = useParams();
  const id = normalizePlate(vehicleId);
  const { range, rangeText, site, siteText, now } = useFilters();
  const nowMs = now.getTime();
  const navigate = useNavigate();
  const vehicles = useVehicles();
  const devices = useDevices();
  const vendors = useVendors();
  const people = usePeople();
  const trips = useTrips();
  const fuel = useFuelData();
  const fuelEvents = useFuelEvents();
  const fuelDays = useFuelDays();
  const signals = useSignals();
  const wb = useWeighbridge();
  const th = useThresholds();
  const generatedAt = useGeneratedAt();
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const canDelete = useCanDelete();

  const vehicle = vehicles.find((v) => v.id === id);
  const row = useMemo(() => (vehicle ? buildRows([vehicle], devices, vendors, people)[0] : undefined), [vehicle, devices, vendors, people]);

  const ownTrips = useMemo(() => trips.filter((t) => t.vehicleId === id).sort((a, b) => a.start - b.start), [trips, id]);
  const rangeTrips = useMemo(() => ownTrips.filter((t) => inRange(t.start, range)).reverse(), [ownTrips, range]);
  const distance = rangeTrips.reduce((s, t) => s + kmSoFar(t, nowMs), 0);
  const completedTrips = rangeTrips.filter((t) => t.status === "completed").length;

  const position = vehicle && row?.gpsDevice ? vehiclePosition(vehicle, ownTrips, nowMs) : undefined;
  const activeTripId = vehicle?.status === "moving" ? position?.trip?.id : undefined;
  const lines: RouteLine[] = useMemo(() => {
    const t = activeTripId ? ownTrips.find((x) => x.id === activeTripId) : undefined;
    return t ? [{ id: t.id, points: tripRoute(t), color: STATUS_HEX.moving }] : [];
  }, [activeTripId, ownTrips]);
  const pinLng = position?.lngLat[0];
  const pinLat = position?.lngLat[1];
  const pins: RoutePin[] = useMemo(
    () => (vehicle && pinLng !== undefined && pinLat !== undefined ? [{ id: vehicle.id, lngLat: [pinLng, pinLat], color: STATUS_HEX[vehicle.status], label: `${formatPlate(vehicle.id)} · ${STATUS_LABEL[vehicle.status]}` }] : []),
    [vehicle, pinLng, pinLat],
  );

  const fuelVehicle = vehicle?.fuelSensorId ? fuel.byVehicle.get(id) : undefined;
  const ownFuelEvents = useMemo(() => fuelEvents.filter((e) => e.vehicleId === id && inRange(e.time, range)).sort((a, b) => b.time - a.time), [fuelEvents, id, range]);
  const consumedL = useMemo(
    () => fuelDays.filter((d) => d.vehicleId === id && d.dayStart + 86_400_000 > range.from.getTime() && d.dayStart <= range.to.getTime()).reduce((s, d) => s + d.consumedL, 0),
    [fuelDays, id, range],
  );

  const ownSignals = useMemo(() => signals.filter((s) => s.subject.kind === "vehicle" && s.subject.id === id && inRange(s.time, range)).sort((a, b) => b.time - a.time), [signals, id, range]);
  const ownWeighments = useMemo(() => wb.weighments.filter((w) => w.vehicleId === id && inRange(w.first.time, range)).sort((a, b) => b.first.time - a.first.time), [wb, id, range]);
  const lastGate = useMemo(() => wb.detections.filter((d) => d.vehicleId === id && d.time <= nowMs).sort((a, b) => b.time - a.time)[0], [wb, id, nowMs]);

  if (!vehicle || !row) {
    return (
      <div className="space-y-3 p-6">
        <BackLink />
        <div className="bg-card rounded-lg border p-8 text-center">
          <p className="font-medium">No vehicle {formatPlate(id) || vehicleId} in the fleet.</p>
          <p className="text-muted-foreground mt-1 text-sm">It may have been added in a demo that has since been reset.</p>
        </div>
      </div>
    );
  }

  const tripColumns: Column<Trip>[] = [
    { key: "start", header: "Start", cell: (t) => <span className="whitespace-nowrap tabular-nums">{fmtWhen(t.start, nowMs)}</span> },
    { key: "route", header: "From → to", cell: (t) => <span className="text-xs">{t.from.label} → {t.to.label}</span> },
    { key: "drv", header: "Driver", cell: (t) => <span className="text-xs">{people.find((p) => p.id === t.driverId)?.name ?? "–"}</span> },
    { key: "km", header: "Distance", numeric: true, cell: (t) => fmtKm(kmSoFar(t, nowMs)) },
    { key: "dur", header: "Duration", numeric: true, cell: (t) => fmtDuration(((t.status === "in_progress" ? Math.min(t.end, nowMs) : t.end) - t.start) / 60_000) },
    { key: "st", header: "Status", cell: (t) => <Pill tone={TRIP_STATUS[t.status].tone}>{TRIP_STATUS[t.status].label}</Pill> },
  ];

  const fuelColumns: Column<FuelEvent>[] = [
    { key: "t", header: "Time", cell: (e) => <span className="whitespace-nowrap tabular-nums">{fmtWhen(e.time, nowMs)}</span> },
    { key: "type", header: "Event", cell: (e) => <Pill tone={FUEL_EVENT[e.type].tone}>{FUEL_EVENT[e.type].label}</Pill> },
    { key: "lv", header: "Before → after", cell: (e) => (e.type === "low_fuel" ? <span className="text-muted-foreground">below {th.lowFuelPct}%</span> : <span className="whitespace-nowrap tabular-nums">{fmtNum(e.beforeL, 1)} → {fmtNum(e.afterL, 1)} L</span>) },
    { key: "amt", header: "Quantity", numeric: true, cell: (e) => (e.type === "low_fuel" ? "–" : `${e.type === "refuel" ? "+" : "−"}${fmtNum(e.amountL, 1)} L`) },
    { key: "loc", header: "Location", cell: (e) => <span className="text-xs">{e.location}</span> },
  ];

  const signalColumns: Column<SignalRow>[] = [
    { key: "t", header: "Time", cell: (s) => <span className="whitespace-nowrap tabular-nums">{fmtWhen(s.time, nowMs)}</span> },
    { key: "title", header: "Signal", cell: (s) => <span className="text-sm">{s.title}</span> },
    { key: "sev", header: "Severity", cell: (s) => <SeverityBadge severity={s.severity} /> },
    { key: "st", header: "Status", cell: (s) => <SignalStatusBadge status={s.status} /> },
  ];

  const wbColumns: Column<WeighmentView>[] = [
    { key: "id", header: "Ticket", cell: (w) => <span className="font-mono text-xs">{w.id}</span> },
    { key: "t", header: "First weight", cell: (w) => <span className="whitespace-nowrap tabular-nums">{fmtWhen(w.first.time, nowMs)}</span> },
    { key: "site", header: "Site", cell: (w) => getSite(w.siteId).name },
    { key: "dir", header: "Direction", cell: (w) => (w.direction === "inward" ? "Inward" : "Outward") },
    { key: "mat", header: "Material", cell: (w) => <span className="text-xs">{w.material}</span> },
    { key: "net", header: "Net", numeric: true, cell: (w) => (w.netKg !== undefined ? fmtKg(w.netKg) : "–") },
    { key: "st", header: "Status", cell: (w) => (w.status === "completed" ? <Pill tone="success">Completed</Pill> : <Pill tone="info">In progress</Pill>) },
    {
      key: "ex",
      header: "Exceptions",
      cell: (w) =>
        w.exceptions.length ? (
          <span className="flex flex-wrap gap-1">
            {w.exceptions.map((x) => (
              <Pill key={x} tone="warning">
                {EXCEPTION_LABEL[x]}
              </Pill>
            ))}
          </span>
        ) : (
          <span className="text-muted-foreground">–</span>
        ),
    },
  ];

  const fuelLevel = fuelVehicle ? levelAt(fuelVehicle.points, fuelVehicle.reportingUntil) : 0;
  const fuelPct = fuelVehicle ? pct(fuelLevel, fuelVehicle.tankL) : 0;
  const outsideSite = !inSite(vehicle.homeSiteId, site);
  const isVendor = vehicle.ownership === "vendor";

  return (
    <>
      <div className="flex flex-wrap items-start gap-4 border-b px-6 py-4">
        <div className="min-w-0 space-y-1">
          <BackLink />
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-bold tracking-tight">{formatPlate(vehicle.id)}</h1>
            <Pill tone={STATUS_TONE[vehicle.status]}>{STATUS_LABEL[vehicle.status]}</Pill>
            <Pill tone={vehicle.fitment === "fitted" ? "info" : "neutral"} dot={false}>
              {vehicle.fitment === "fitted" ? "GPS-fitted" : isVendor ? "Vendor · no GPS" : "Not fitted"}
            </Pill>
            {vehicle.addedInDemo && (
              <Pill tone="info" dot={false}>
                Added in demo
              </Pill>
            )}
          </div>
          <p className="text-muted-foreground text-sm">
            {vehicle.category} · {vehicle.model} · {getSite(vehicle.homeSiteId).name}
          </p>
          <p className="text-muted-foreground text-xs">
            Ardee Engineering · {siteText} · {rangeText}
          </p>
        </div>
        <div className="ml-auto flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => setEditing(true)}>
            <Pencil className="size-4" aria-hidden /> Edit
          </Button>
          {canDelete && (
            <Button variant="outline" size="sm" className="text-status-danger" onClick={() => setDeleting(true)}>
              <Trash2 className="size-4" aria-hidden /> Delete
            </Button>
          )}
        </div>
      </div>

      <div className="space-y-4 p-6">
        {outsideSite && (
          <Note>
            This vehicle belongs to {getSite(vehicle.homeSiteId).name}, outside the site in view ({siteText}). Its own records are shown below.
          </Note>
        )}

        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
          <StatCard label="Trips" value={rangeTrips.length} sub={`${completedTrips} completed`} hint={`Trips this vehicle started in ${rangeText}.`} />
          <StatCard label="Distance" value={fmtKm(distance)} sub={rangeTrips.length ? `${fmtKm(distance / rangeTrips.length)} per trip` : "no trips"} hint="Kilometres driven on those trips (so far, for trips in progress)." />
          <StatCard label="Fuel events" value={fuelVehicle ? ownFuelEvents.length : "–"} sub={fuelVehicle ? `${fmtL(consumedL)} consumed` : "no fuel sensor"} hint="Fuel-sensor events for this vehicle in the date range. Consumed = litres used." />
          <StatCard label="Signals" value={ownSignals.length} sub={`${ownSignals.filter((s) => s.status === "open").length} open`} hint="Signals raised on this vehicle in the date range. Open = not yet resolved." tone={ownSignals.some((s) => s.status === "open") ? "warning" : "neutral"} />
          <StatCard label="Weighments" value={ownWeighments.length} sub={ownWeighments.length ? `${fmtKg(ownWeighments.reduce((s, w) => s + (w.netKg ?? 0), 0))} net` : "none in range"} hint="Weighbridge weighments of this vehicle in the date range, with total net weight." />
          <StatCard label="GPS tracker" value={<span className="text-base">{GPS_LABEL[row.gps]}</span>} tone={GPS_TONE[row.gps]} sub={row.gpsDevice ? row.gpsDevice.id : FITMENT_LABEL[vehicle.fitment]} hint="Live GPS status now, with the tracker ID (or fitment if there is no tracker)." />
        </div>

        <div className="grid gap-4 xl:grid-cols-3">
          <Section title="Summary">
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
              <Fact k="Registration">
                <PlateText plate={vehicle.id} />
              </Fact>
              <Fact k="Category">{vehicle.category}</Fact>
              <Fact k="Make and model">{vehicle.model}</Fact>
              <Fact k="Ownership">{ownershipText(row)}</Fact>
              <Fact k="Site / hub">
                {getSite(vehicle.homeSiteId).name} · {getSite(vehicle.homeSiteId).location}
              </Fact>
              <Fact k="Assigned driver">
                {row.driver ? (
                  <span>
                    {row.driver.name} <span className="text-muted-foreground text-xs">({row.driver.id}{row.driver.licenceNo ? ` · ${row.driver.licenceNo}` : ""})</span>
                  </span>
                ) : (
                  <span className="text-muted-foreground">None (pool vehicle)</span>
                )}
              </Fact>
              <Fact k="Tare">{fmtKg(vehicle.tareKg)}</Fact>
              <Fact k="Payload capacity">{vehicle.capacityKg ? fmtKg(vehicle.capacityKg) : "–"}</Fact>
              {vehicle.tankL !== undefined && <Fact k="Fuel tank">{fmtL(vehicle.tankL)}</Fact>}
            </dl>
          </Section>

          <Section title="Devices">
            <div className="space-y-3 text-sm">
              <DeviceLine
                name="GPS tracker"
                device={row.gpsDevice}
                state={<Pill tone={GPS_TONE[row.gps]}>{GPS_LABEL[row.gps]}</Pill>}
                fallback={vehicle.fitment === "not_applicable" ? "Vendor vehicle: no Ardee device fitted." : vehicle.fitment === "not_fitted" ? "No GPS tracker fitted." : "Fitted, but it hasn't reported yet."}
                lastSeen={(d) => (d.lastSeenMinAgo < 3 ? "just now" : fmtAgo(generatedAt - d.lastSeenMinAgo * 60_000, nowMs))}
              />
              <DeviceLine
                name="Fuel sensor"
                device={row.fuelSensor}
                state={<Pill tone={FUEL_TONE[row.fuel]}>{FUEL_LABEL[row.fuel]}</Pill>}
                fallback="No fuel sensor fitted."
                lastSeen={(d) => (d.lastSeenMinAgo < 3 ? "just now" : fmtAgo(generatedAt - d.lastSeenMinAgo * 60_000, nowMs))}
              />
            </div>
          </Section>

          <Section title="Current location">
            {position ? (
              <div className="space-y-2">
                <RouteMap lines={lines} pins={pins} className="h-[240px]" />
                <p className="text-sm">
                  {vehicle.status === "moving" && position.trip ? (
                    <>
                      On the way: {position.trip.from.label} → {position.trip.to.label}, about {position.speedKmh} km/h.
                    </>
                  ) : vehicle.status === "offline" ? (
                    <>Last known position, {fmtAgo(position.at, nowMs)} (device offline).</>
                  ) : (
                    <>
                      {STATUS_LABEL[vehicle.status]} at {position.trip && position.trip.status !== "cancelled" ? position.trip.to.label : getSite(vehicle.homeSiteId).name}; ignition {position.ignition}.
                    </>
                  )}
                </p>
              </div>
            ) : (
              <div className="text-muted-foreground flex h-full min-h-[200px] flex-col items-center justify-center gap-2 rounded-md border border-dashed p-4 text-center text-sm">
                <MapPinOff className="size-6" aria-hidden />
                {vehicle.fitment === "fitted" ? (
                  <p>No GPS position yet: the GPS tracker hasn't reported.</p>
                ) : (
                  <p>{isVendor ? "Vendor vehicle without GPS" : "No GPS device fitted"}, so there is no live location.</p>
                )}
                {lastGate && (
                  <p className="text-foreground text-xs">
                    Last detected at gate: {getSite(lastGate.siteId).name} weighbridge, {fmtWhen(lastGate.time, nowMs)} ({CLASS_LABEL[lastGate.cls]}).
                  </p>
                )}
              </div>
            )}
          </Section>
        </div>

        <Section
          title={`Trip history · ${rangeText}`}
          aside={
            <span className="text-muted-foreground text-xs">
              {rangeTrips.length} trips · {fmtKm(distance)}
            </span>
          }
        >
          {vehicle.fitment !== "fitted" ? (
            <p className="text-muted-foreground text-sm">Trips are recorded from the GPS tracker, so there are none for a vehicle without GPS.</p>
          ) : (
            <SimpleTable columns={tripColumns} rows={rangeTrips} rowKey={(t) => t.id} onRowClick={(t) => navigate(`/trips?trip=${t.id}`)} empty="No trips in this date range." pageSize={10} dense />
          )}
        </Section>

        <Section
          title={`Fuel history · ${rangeText}`}
          aside={
            fuelVehicle && (
              <Link to={`/fuel-energy?vehicle=${vehicle.id}`} className="text-primary inline-flex items-center gap-1 text-xs hover:underline">
                Open in Fuel & Energy <ExternalLink className="size-3" aria-hidden />
              </Link>
            )
          }
        >
          {fuelVehicle ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-4 text-sm">
                <span>
                  Latest level <span className="font-semibold tabular-nums">{fmtL(fuelLevel)}</span> of {fmtL(fuelVehicle.tankL)} ({fuelPct}%)
                </span>
                <div className="bg-muted h-2 w-40 overflow-hidden rounded-full" role="meter" aria-valuenow={fuelPct} aria-valuemin={0} aria-valuemax={100} aria-label="Fuel level">
                  <div className={fuelPct < th.lowFuelPct ? "bg-status-danger h-full" : "h-full bg-[var(--chart-1)]"} style={{ width: `${Math.min(100, fuelPct)}%` }} />
                </div>
                <span className="text-muted-foreground text-xs">reading {fmtWhen(fuelVehicle.reportingUntil, nowMs)}</span>
                <span className="text-muted-foreground text-xs">· {fmtL(consumedL)} consumed in range</span>
              </div>
              <SimpleTable columns={fuelColumns} rows={ownFuelEvents} rowKey={(e) => e.id} onRowClick={() => navigate(`/fuel-energy?vehicle=${vehicle.id}`)} empty="No fuel events in this date range." pageSize={10} dense />
              <p className="text-muted-foreground text-xs">A fuel drop is flagged for review; it is confirmed only after checking with the driver and the fuel register.</p>
            </div>
          ) : (
            <p className="text-muted-foreground text-sm">No fuel sensor on this vehicle, so there is no fuel history.</p>
          )}
        </Section>

        <div className="grid gap-4 xl:grid-cols-2">
          <Section
            title={`Signals · ${rangeText}`}
            aside={
              <Link to="/signals" className="text-primary inline-flex items-center gap-1 text-xs hover:underline">
                All signals <ExternalLink className="size-3" aria-hidden />
              </Link>
            }
          >
            <SimpleTable columns={signalColumns} rows={ownSignals} rowKey={(s) => s.id} onRowClick={(s) => navigate(`/signals?signal=${encodeURIComponent(s.id)}`)} empty="No signals for this vehicle in this date range." pageSize={10} dense />
          </Section>
          <Section title={`Weighbridge history · ${rangeText}`}>
            <SimpleTable columns={wbColumns} rows={ownWeighments} rowKey={(w) => w.id} onRowClick={(w) => navigate(`/weighbridge?ticket=${encodeURIComponent(w.id)}`)} empty="No weighments for this vehicle in this date range." pageSize={10} dense />
          </Section>
        </div>
        <PartsIssued vehicleId={vehicle.id} />
      </div>
      <VehicleFormDialog open={editing} onOpenChange={setEditing} vehicle={vehicle} />
      <DeleteVehicleDialog vehicle={deleting ? vehicle : null} onClose={() => setDeleting(false)} onDeleted={() => navigate("/vehicles")} />
    </>
  );
}

function BackLink() {
  return (
    <Link to="/vehicles" className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-xs">
      <ArrowLeft className="size-3.5" aria-hidden /> All vehicles
    </Link>
  );
}

function Section({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="bg-card space-y-3 rounded-lg border p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-sm font-bold">{title}</h2>
        {aside && <div className="ml-auto">{aside}</div>}
      </div>
      {children}
    </section>
  );
}

function Fact({ k, children }: { k: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{k}</dt>
      <dd className="min-w-0">{children}</dd>
    </>
  );
}

function Note({ children }: { children: ReactNode }) {
  return (
    <div className="text-muted-foreground flex items-start gap-2 rounded-md border border-dashed px-3 py-2 text-xs">
      <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
      <span>{children}</span>
    </div>
  );
}

function DeviceLine({ name, device, state, fallback, lastSeen }: { name: string; device?: Device; state: ReactNode; fallback: string; lastSeen: (d: Device) => string }) {
  return (
    <div className="space-y-1 border-b pb-3 last:border-b-0 last:pb-0">
      <div className="flex items-center gap-2">
        <span className="font-medium">{name}</span>
        <span className="ml-auto">{state}</span>
      </div>
      {device ? (
        <dl className="text-muted-foreground grid grid-cols-[auto_1fr] gap-x-3 text-xs">
          <dt>Device ID</dt>
          <dd className="text-foreground font-mono">{device.id}</dd>
          <dt>Model</dt>
          <dd>{device.model}</dd>
          <dt>Type</dt>
          <dd>{DEVICE_NAME[device.type] ?? device.type}</dd>
          <dt>Last data</dt>
          <dd>{lastSeen(device)}</dd>
        </dl>
      ) : (
        <p className="text-muted-foreground text-xs">{fallback}</p>
      )}
    </div>
  );
}
