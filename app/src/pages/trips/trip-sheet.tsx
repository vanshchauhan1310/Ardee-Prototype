import { useMemo, useState, type ReactNode } from "react";
import { Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Link } from "react-router";
import { Pill } from "@/components/common/badges";
import { useCanDelete } from "@/components/common/confirm-delete";
import { DeleteTripDialog } from "./delete-trip-dialog";
import { KIND_LABEL, KIND_TONE, loadKind } from "./trip-load";
import { useTripLoads } from "./use-trip-loads";
import { PlateText } from "@/components/common/plate";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { getSite } from "@/config/sites";
import { kmSoFar } from "@/data/trips";
import type { Trip } from "@/data/types";
import { fmtDateTime, fmtDuration, fmtKm, fmtWhen } from "@/lib/format";
import { cn } from "@/lib/utils";
import { positionOnTrip, tripRoute, tripShare } from "@/map/geometry";
import { RouteMap, type RouteLine, type RoutePin } from "@/map/route-map";
import { useMinute } from "@/store/clock";
import { useFilters } from "@/store/filters";
import { usePeople, useThresholds, useTrips, useVehicles } from "@/store/selectors";
import { TRIP_STATUS_LABEL, TRIP_STATUS_TONE, splitRoute, tripMinutes } from "./trip-utils";

const ROUTE_COLOR = "#3156c9";

/** Doc 5.4 "selecting a trip opens its detailed timeline/map". */
export function TripSheet({ tripId, onClose }: { tripId: string | null; onClose: () => void }) {
  return (
    <Sheet open={Boolean(tripId)} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="w-full gap-0 overflow-y-auto sm:max-w-2xl">{tripId && <Body key={tripId} tripId={tripId} onClose={onClose} />}</SheetContent>
    </Sheet>
  );
}

function Body({ tripId, onClose }: { tripId: string; onClose: () => void }) {
  const [deleting, setDeleting] = useState(false);
  const load = useTripLoads().get(tripId);
  const canDelete = useCanDelete();
  const { now } = useFilters();
  const nowMs = now.getTime();
  const minute = useMinute();
  const trip = useTrips().find((t) => t.id === tripId);
  const vehicle = useVehicles().find((v) => v.id === trip?.vehicleId);
  const driver = usePeople().find((p) => p.id === trip?.driverId);
  const th = useThresholds();

  const { lines, pins } = useMemo(() => (trip ? routeView(trip, minute) : { lines: [], pins: [] }), [trip, minute]);

  if (!trip) {
    return (
      <SheetHeader>
        <SheetTitle>Trip not found</SheetTitle>
        <SheetDescription>No trip {tripId} in the sample data. It may be older than the 90 days kept, or the demo data was reset.</SheetDescription>
      </SheetHeader>
    );
  }

  const km = kmSoFar(trip, nowMs);
  const minutes = tripMinutes(trip, nowMs);
  const overspeed = trip.status !== "cancelled" && trip.maxSpeedKmh > th.overspeedKmh;
  const share = Math.round(tripShare(trip, nowMs) * 100);

  return (
    <>
      <SheetHeader className="border-b">
        <SheetTitle className="flex flex-wrap items-center gap-2 text-lg">
          <span className="font-mono text-base">{trip.id}</span>
          <Pill tone={TRIP_STATUS_TONE[trip.status]}>{TRIP_STATUS_LABEL[trip.status]}</Pill>
        </SheetTitle>
        {canDelete && (
          <div>
            <Button variant="outline" size="sm" className="text-status-danger" onClick={() => setDeleting(true)}>
              <Trash2 className="size-3.5" aria-hidden /> Delete
            </Button>
          </div>
        )}
        <DeleteTripDialog trip={deleting ? trip : null} now={nowMs} onClose={() => setDeleting(false)} onDeleted={onClose} />
        <SheetDescription>
          {trip.from.label} → {trip.to.label} · {getSite(trip.siteId).name}
        </SheetDescription>
      </SheetHeader>
      <div className="space-y-5 p-4">
        <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
          <Fact
            label="Vehicle"
            value={
              <Link to={`/vehicles/${trip.vehicleId}`} className="hover:underline">
                <PlateText plate={trip.vehicleId} />
              </Link>
            }
            sub={vehicle ? `${vehicle.category} · ${vehicle.model}` : undefined}
          />
          <Fact
            label="Driver"
            value={
              driver ? (
                <Link to={`/drivers?driver=${driver.id}`} className="hover:underline">
                  {driver.name}
                </Link>
              ) : (
                "Not assigned"
              )
            }
            sub={driver?.id}
          />
          <Fact label="Status" value={<Pill tone={TRIP_STATUS_TONE[trip.status]}>{TRIP_STATUS_LABEL[trip.status]}</Pill>} />
          <Fact label="Start" value={fmtDateTime(trip.start)} sub={trip.from.label} />
          <Fact
            label={trip.status === "in_progress" ? "Expected end" : "End"}
            value={fmtDateTime(trip.end)}
            sub={trip.status === "cancelled" ? "Did not leave" : trip.to.label}
          />
          <Fact label={trip.status === "in_progress" ? "Distance so far" : "Distance"} value={fmtKm(km)} sub={trip.status === "in_progress" ? `of ${fmtKm(trip.km)} planned` : undefined} />
          <Fact label={trip.status === "in_progress" ? "Driving so far" : "Duration"} value={trip.status === "cancelled" ? "–" : fmtDuration(minutes)} />
          <Fact
            label="Max speed"
            value={
              trip.status === "cancelled" ? (
                "–"
              ) : (
                <span className={cn("inline-flex items-center gap-2", overspeed && "text-status-danger")}>
                  {trip.maxSpeedKmh} km/h {overspeed && <Pill tone="danger">Overspeed</Pill>}
                </span>
              )
            }
            sub={`Limit ${th.overspeedKmh} km/h (Configuration)`}
          />
          <Fact label="Site" value={getSite(trip.siteId).name} sub={getSite(trip.siteId).location} />
          {trip.status !== "cancelled" && load && (
            <Fact
              label="Load"
              value={
                <span className="flex flex-wrap items-center gap-2">
                  <Pill tone={KIND_TONE[loadKind(load)]}>{KIND_LABEL[loadKind(load)]}</Pill>
                  {load.state === "loaded" && load.netKg !== undefined && <span className="tabular-nums">{load.netKg.toLocaleString("en-IN")} kg</span>}
                </span>
              }
              sub={
                <>
                  {load.basis}
                  {load.ticketId && (
                    <>
                      {" "}
                      <Link className="underline underline-offset-2" to={`/weighbridge?ticket=${encodeURIComponent(load.ticketId)}`}>
                        Open ticket
                      </Link>
                    </>
                  )}
                </>
              }
            />
          )}
        </div>

        <section>
          <h3 className="mb-2 text-sm font-bold">Route</h3>
          <RouteMap lines={lines} pins={pins} className="h-72" />
          {trip.status === "in_progress" && <p className="text-muted-foreground mt-1 text-xs">Solid: driven so far ({share}%). Dashed: still to go. The pin is where the vehicle is now.</p>}
          {trip.status === "cancelled" && <p className="text-muted-foreground mt-1 text-xs">Cancelled before leaving {trip.from.label}; no route was driven.</p>}
        </section>

        <section>
          <h3 className="mb-2 text-sm font-bold">Timeline</h3>
          <ol className="relative space-y-3 border-l pl-4 text-sm">
            <TimelineItem time={fmtWhen(trip.start, nowMs)} title={`Started from ${trip.from.label}`} tone="success" />
            {trip.status === "in_progress" && (
              <>
                <TimelineItem time={`Now · ${fmtWhen(nowMs, nowMs)}`} title={`On the way · ${fmtKm(km)} driven, ${share}% of the route`} tone="info" />
                <TimelineItem time={`Expected ${fmtWhen(trip.end, nowMs)}`} title={`Arrive at ${trip.to.label}`} tone="neutral" pending />
              </>
            )}
            {trip.status === "completed" && <TimelineItem time={fmtWhen(trip.end, nowMs)} title={`Arrived at ${trip.to.label} · ${fmtKm(trip.km)} in ${fmtDuration(minutes)}`} tone="success" />}
            {trip.status === "cancelled" && <TimelineItem time={fmtWhen(trip.end, nowMs)} title="Trip cancelled" tone="neutral" />}
          </ol>
        </section>
        <p className="text-muted-foreground text-xs">Trip records come from the vehicle's GPS device. Sample data.</p>
      </div>
    </>
  );
}

function routeView(trip: Trip, now: number): { lines: RouteLine[]; pins: RoutePin[] } {
  const pts = tripRoute(trip);
  const start: RoutePin = { id: "start", lngLat: pts[0], color: "#16a34a", label: `Start: ${trip.from.label}` };
  const end: RoutePin = { id: "end", lngLat: pts[pts.length - 1], color: "#dc2626", label: `${trip.status === "in_progress" ? "Destination" : "End"}: ${trip.to.label}` };
  if (trip.status === "cancelled") return { lines: [], pins: [start] };
  if (trip.status === "completed") return { lines: [{ id: "route", points: pts, color: ROUTE_COLOR }], pins: [start, end] };
  const { done, rest } = splitRoute(pts, tripShare(trip, now));
  const lines: RouteLine[] = [];
  if (done.length > 1) lines.push({ id: "done", points: done, color: ROUTE_COLOR });
  if (rest.length > 1) lines.push({ id: "rest", points: rest, color: ROUTE_COLOR, dashed: true });
  const here: RoutePin = { id: "now", lngLat: positionOnTrip(trip, now), color: "#2563eb", label: "Vehicle now" };
  return { lines, pins: [start, end, here] };
}

function TimelineItem({ time, title, tone, pending }: { time: string; title: string; tone: "success" | "info" | "neutral"; pending?: boolean }) {
  const dot = tone === "success" ? "bg-status-success" : tone === "info" ? "bg-status-info" : "bg-status-neutral";
  return (
    <li className="relative">
      <span className={cn("absolute top-1.5 -left-[21px] size-2.5 rounded-full ring-2 ring-[var(--background)]", dot, pending && "opacity-50")} aria-hidden />
      <div className="text-muted-foreground text-xs tabular-nums">{time}</div>
      <div className={cn("font-medium", pending && "text-muted-foreground")}>{title}</div>
    </li>
  );
}

function Fact({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="rounded-md border px-3 py-2">
      <div className="text-muted-foreground text-xs">{label}</div>
      <div className="font-semibold">{value}</div>
      {sub && <div className="text-muted-foreground text-xs">{sub}</div>}
    </div>
  );
}
