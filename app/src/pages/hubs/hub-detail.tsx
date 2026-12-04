import { useMemo, useState, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { startOfDay } from "date-fns";
import { ArrowLeft, CalendarCheck, MapPin, Scale, Trash2 } from "lucide-react";
import { Pill, SeverityBadge, SignalStatusBadge } from "@/components/common/badges";
import { useCanDelete } from "@/components/common/confirm-delete";
import { PlateText } from "@/components/common/plate";
import { SimpleTable } from "@/components/common/simple-table";
import { StatCard } from "@/components/common/stat-card";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { SITES, type SiteId } from "@/config/sites";
import { kmSoFar } from "@/data/trips";
import type { Person, Vehicle } from "@/data/types";
import { CLASS_LABEL } from "@/data/weighbridge";
import { fmtAgo, fmtKg, fmtKm, fmtWhen } from "@/lib/format";
import { useFilters } from "@/store/filters";
import { inRange, inSite, useGeneratedAt, usePeople, useSignals, useTrips, useWeighbridge } from "@/store/selectors";
import { deviceLastSync } from "../attendance/attendance-meta";
import { AttendanceTree } from "../attendance/attendance-tree";
import { DeletePersonDialog } from "../attendance/delete-person-dialog";
import { DeleteVehicleDialog } from "../vehicles/delete-vehicle-dialog";
import { canSeeSignal } from "../signals/signal-meta";
import { LIVE_STATUS_LABEL, useHubSummary } from "./hub-summary";

const FITMENT_LABEL: Record<Vehicle["fitment"], string> = { fitted: "GPS fitted", not_fitted: "Not fitted", not_applicable: "Vendor (no GPS)" };

/** Doc 5.5 hub detail: attendance, vehicles, recent punches and site activity. */
export function HubDetail() {
  const { siteId = "" } = useParams();
  const { site } = useFilters();
  const known = SITES.some((s) => s.id === siteId);

  const back = (
    <Button variant="outline" size="sm" asChild>
      <Link to="/hubs">
        <ArrowLeft className="size-4" aria-hidden /> All hubs
      </Link>
    </Button>
  );

  if (!known || !inSite(siteId as SiteId, site)) {
    return (
      <>
        <PageHeader page="hubs" actions={back} />
        <div className="text-muted-foreground p-6 text-sm">
          {known ? "This hub is outside the current site filter." : `There is no hub "${siteId}".`} <Link className="underline" to="/hubs">Back to hubs</Link>
        </div>
      </>
    );
  }
  return <Detail siteId={siteId as SiteId} back={back} />;
}

function Detail({ siteId, back }: { siteId: SiteId; back: ReactNode }) {
  const { range, rangeText, role, now } = useFilters();
  const nowMs = now.getTime();
  const navigate = useNavigate();
  const [deletingVehicle, setDeletingVehicle] = useState<Vehicle | null>(null);
  const [deletingPerson, setDeletingPerson] = useState<Person | null>(null);
  const canDelete = useCanDelete();
  const generatedAt = useGeneratedAt();
  const h = useHubSummary(siteId)!;
  const people = usePeople();
  const trips = useTrips();
  const signals = useSignals();
  const wb = useWeighbridge();
  const peopleById = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);
  const todayStart = startOfDay(now).getTime();

  const punches = useMemo(
    () =>
      h.today
        .flatMap((r) => [
          ...(r.checkIn !== undefined ? [{ id: `${r.id}:in`, kind: "in" as const, t: r.checkIn, rec: r }] : []),
          ...(r.checkOut !== undefined ? [{ id: `${r.id}:out`, kind: "out" as const, t: r.checkOut, rec: r }] : []),
        ])
        .sort((a, b) => b.t - a.t)
        .slice(0, 12),
    [h.today],
  );
  const treeRows = useMemo(() => h.today.map((rec) => ({ rec, person: peopleById.get(rec.personId)! })), [h.today, peopleById]);

  const tripsToday = useMemo(() => trips.filter((t) => t.siteId === siteId && t.start >= todayStart && t.start <= nowMs), [trips, siteId, todayStart, nowMs]);
  const kmToday = tripsToday.reduce((n, t) => n + kmSoFar(t, nowMs), 0);
  const siteSignals = useMemo(
    () => signals.filter((s) => s.siteId === siteId && canSeeSignal(role, s) && inRange(s.time, range)).sort((a, b) => b.time - a.time),
    [signals, siteId, role, range],
  );
  const weighments = useMemo(
    () => (h.site.weighbridge ? wb.weighments.filter((w) => w.siteId === siteId && inRange(w.first.time, range)).sort((a, b) => b.first.time - a.first.time) : []),
    [wb, siteId, range, h.site.weighbridge],
  );
  const dev = h.attendanceDevice;
  const lastSync = dev ? deviceLastSync(dev, nowMs, generatedAt) : undefined;
  const attLink = `/attendance?hub=${siteId}`;
  const leaveOff = h.today.length - h.rostered;

  return (
    <>
      <PageHeader
        page="hubs"
        actions={
          <>
            {back}
            <Button variant="outline" size="sm" asChild>
              <Link to={attLink}>
                <CalendarCheck className="size-4" aria-hidden /> Attendance
              </Link>
            </Button>
          </>
        }
      />
      <div className="space-y-6 p-6">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-lg font-bold">{h.site.name}</h2>
          <span className="text-muted-foreground flex items-center gap-1 text-sm">
            <MapPin className="size-3.5" aria-hidden /> {h.site.location} · {h.site.region}
          </span>
          <Pill tone={h.active ? "success" : "neutral"}>{h.active ? "Active" : "Inactive"}</Pill>
          {h.site.weighbridge && (
            <Pill tone="info" dot={false}>
              <Scale className="size-3" aria-hidden /> Weighbridge + ANPR
            </Pill>
          )}
          <span className="text-muted-foreground text-xs">
            Attendance device <span className="font-mono">{dev?.id ?? "–"}</span>{" "}
            {dev && <Pill tone={dev.status === "online" ? "success" : "danger"}>{dev.status === "online" ? "Online" : "Offline"}</Pill>}
            {lastSync !== undefined && <> · last sync {fmtWhen(lastSync, nowMs)} ({fmtAgo(lastSync, nowMs)})</>}
          </span>
        </div>

        <Section title="Attendance today" action={<Link className="text-sm underline underline-offset-2" to={attLink}>Open in Attendance</Link>}>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
            <StatCard label="Registered" value={h.people.length} sub={`${h.employees} employees · ${h.thirdParty} third party`} hint="People registered at this hub." />
            <StatCard label="Rostered" value={h.rostered} hint="Due at work today: everyone not on leave or weekly off." />
            <StatCard label="Checked in" value={h.checkedIn} tone="info" hint="Checked in today, not yet checked out." />
            <StatCard label="Checked out" value={h.checkedOut} tone="success" hint="Checked in and checked out today." />
            <StatCard label="Yet to check in" value={h.yetToCheckIn} hint="Rostered but not checked in yet." />
            <StatCard label="Absent" value={h.absent} tone={h.absent ? "danger" : "neutral"} hint="Rostered and marked absent today." />
            <StatCard label="Leave / weekly off" value={leaveOff} hint="On leave or weekly off today, so not rostered." />
          </div>
          <p className="text-muted-foreground mt-2 text-xs">
            {h.checkedIn} checked in + {h.checkedOut} checked out + {h.yetToCheckIn} yet to check in + {h.absent} absent = {h.rostered} rostered.
            {h.pendingSync > 0 && <span className="text-status-high font-medium"> {h.pendingSync} records pending sync: the device is offline.</span>}
          </p>
        </Section>

        <Section title="Vehicles" action={<span className="text-muted-foreground text-xs">by home hub, status now</span>}>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-8">
            <StatCard label="Assigned" value={h.vehicles.length} hint="Vehicles with this hub as their home hub." />
            <StatCard label="GPS fitted" value={h.fitted} hint="Ardee vehicles with a GPS tracker." />
            <StatCard label="Not fitted" value={h.notFitted} hint="Ardee vehicles with no GPS device." />
            <StatCard label="Vendor" value={h.vendor} hint="Third-party vehicles; GPS doesn't apply." />
            <StatCard label="Moving" value={h.byStatus.moving} tone="success" hint="GPS-fitted vehicles driving right now." />
            <StatCard label="Stopped / idle" value={h.byStatus.stopped + h.byStatus.idle} tone="warning" sub={`${h.byStatus.stopped} stopped · ${h.byStatus.idle} idle`} hint="Online but not moving. Idle = engine on." />
            <StatCard label="Offline" value={h.byStatus.offline} tone={h.byStatus.offline ? "danger" : "neutral"} hint="GPS-fitted vehicles not reporting right now." />
            <StatCard label="No GPS" value={h.byStatus.no_gps} hint="Not fitted or vendor vehicles: no live position." />
          </div>
          <div className="mt-3">
            <SimpleTable<Vehicle>
              dense
              pageSize={10}
              rows={h.vehicles}
              rowKey={(v) => v.id}
              onRowClick={(v) => navigate(`/vehicles/${v.id}`)}
              empty="No vehicles assigned to this hub."
              columns={[
                { key: "p", header: "Vehicle", cell: (v) => <Link to={`/vehicles/${v.id}`} onClick={(e) => e.stopPropagation()}><PlateText plate={v.id} /></Link> },
                { key: "c", header: "Type", cell: (v) => `${v.category} · ${v.model}` },
                { key: "o", header: "Ownership", cell: (v) => (v.ownership === "ardee" ? "Ardee" : "Vendor") },
                { key: "f", header: "Fitment", cell: (v) => FITMENT_LABEL[v.fitment] },
                {
                  key: "s",
                  header: "Status",
                  cell: (v) => (
                    <Pill tone={v.status === "moving" ? "success" : v.status === "offline" ? "danger" : v.status === "no_gps" ? "neutral" : "warning"}>{LIVE_STATUS_LABEL[v.status]}</Pill>
                  ),
                },
                {
                  key: "x",
                  header: <span className="sr-only">Actions</span>,
                  cell: (v) =>
                    canDelete ? (
                      <Button variant="ghost" size="sm" className="text-status-danger" aria-label={`Delete ${v.plate}`} onClick={(e) => (e.stopPropagation(), setDeletingVehicle(v))}>
                        <Trash2 className="size-3.5" aria-hidden />
                      </Button>
                    ) : null,
                },
              ]}
            />
          </div>
        </Section>

        <div className="grid gap-6 xl:grid-cols-2">
          <Section title="Recent check-ins / check-outs" action={<Link className="text-sm underline underline-offset-2" to={attLink}>All</Link>}>
            {punches.length === 0 ? (
              <p className="text-muted-foreground text-sm">No punches yet today.</p>
            ) : (
              <ul className="divide-y rounded-lg border text-sm">
                {punches.map((p) => {
                  const person = peopleById.get(p.rec.personId);
                  return (
                    <li key={p.id}>
                      <Link to={`/attendance?person=${p.rec.personId}`} className="hover:bg-muted/50 flex items-center gap-3 px-3 py-1.5">
                        <span className="text-muted-foreground w-12 tabular-nums">{fmtWhen(p.t, nowMs)}</span>
                        <Pill tone={p.kind === "in" ? "info" : "success"}>{p.kind === "in" ? "Check-in" : "Check-out"}</Pill>
                        <span className="font-medium">{person?.name ?? p.rec.personId}</span>
                        <span className="text-muted-foreground text-xs">{person?.company}</span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </Section>

          <Section title="Trips today" action={<Link className="text-sm underline underline-offset-2" to="/trips">Trips</Link>}>
            <div className="grid grid-cols-3 gap-3">
              <StatCard label="Trips started" value={tripsToday.length} hint="Trips from this hub started today." />
              <StatCard label="In progress" value={tripsToday.filter((t) => t.status === "in_progress").length} tone="success" hint="Today's trips still under way." />
              <StatCard label="Distance" value={fmtKm(kmToday)} hint="Kilometres driven on today's trips so far." />
            </div>
            <ul className="mt-3 space-y-1 text-sm">
              {[...tripsToday].sort((a, b) => b.start - a.start).slice(0, 6).map((t) => (
                <li key={t.id}>
                  <Link to={`/trips?trip=${t.id}`} className="hover:bg-muted/50 flex flex-wrap items-center gap-2 rounded px-1 py-0.5">
                    <span className="text-muted-foreground w-12 tabular-nums">{fmtWhen(t.start, nowMs)}</span>
                    <PlateText plate={t.vehicleId} />
                    <span className="text-xs">
                      {t.from.label} → {t.to.label}
                    </span>
                    <span className="text-muted-foreground ml-auto text-xs tabular-nums">{fmtKm(kmSoFar(t, nowMs))}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </Section>
        </div>

        <DeleteVehicleDialog vehicle={deletingVehicle} onClose={() => setDeletingVehicle(null)} />
        <DeletePersonDialog person={deletingPerson} onClose={() => setDeletingPerson(null)} />
        <Section title="People by department / company" action={<Link className="text-sm underline underline-offset-2" to={attLink}>Open in Attendance</Link>}>
          <AttendanceTree
            rows={treeRows}
            statuses={["checked_in", "checked_out", "yet_to_check_in", "absent"]}
            showHubLevel={false}
            showTimes
            onPerson={(id) => navigate(`/attendance?person=${id}`)}
            onDeletePerson={canDelete ? setDeletingPerson : undefined}
            footer={<p className="text-muted-foreground text-xs">Today. Employees by department, third-party personnel by company. The total equals the attendance summary above.</p>}
          />
        </Section>

        <div className="grid gap-6 xl:grid-cols-2">
          <Section title={`Signals · ${rangeText}`} action={<Link className="text-sm underline underline-offset-2" to="/signals">Signals</Link>}>
            {siteSignals.length === 0 ? (
              <p className="text-muted-foreground text-sm">No signals for this hub in the range.</p>
            ) : (
              <ul className="divide-y rounded-lg border text-sm">
                {siteSignals.slice(0, 10).map((s) => (
                  <li key={s.id}>
                    <Link to={s.link ?? `/signals?signal=${encodeURIComponent(s.id)}`} className="hover:bg-muted/50 flex flex-wrap items-center gap-2 px-3 py-1.5">
                      <span className="text-muted-foreground w-24 tabular-nums">{fmtWhen(s.time, nowMs)}</span>
                      <SeverityBadge severity={s.severity} />
                      <span className="font-medium">{s.title}</span>
                      <span className="text-muted-foreground text-xs">{s.subject.label}</span>
                      <span className="ml-auto">
                        <SignalStatusBadge status={s.status} />
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
            {siteSignals.length > 10 && <p className="text-muted-foreground mt-1 text-xs">Latest 10 of {siteSignals.length}.</p>}
          </Section>

          {h.site.weighbridge && (
            <Section title={`Weighments · ${rangeText}`} action={<Link className="text-sm underline underline-offset-2" to="/weighbridge">Weighbridge</Link>}>
              <p className="text-muted-foreground mb-2 text-xs">
                {weighments.length} transactions · {weighments.filter((w) => w.status === "in_progress").length} awaiting second weight
              </p>
              {weighments.length === 0 ? (
                <p className="text-muted-foreground text-sm">No weighments in the range.</p>
              ) : (
                <ul className="divide-y rounded-lg border text-sm">
                  {weighments.slice(0, 10).map((w) => (
                    <li key={w.id}>
                      <Link to={`/weighbridge?ticket=${w.id}`} className="hover:bg-muted/50 flex flex-wrap items-center gap-2 px-3 py-1.5">
                        <span className="text-muted-foreground w-24 tabular-nums">{fmtWhen(w.first.time, nowMs)}</span>
                        <PlateText plate={w.plate} />
                        <span className="text-xs">{CLASS_LABEL[w.cls]}</span>
                        <span className="text-muted-foreground text-xs">{w.material}</span>
                        <span className="ml-auto text-xs tabular-nums">{w.netKg !== undefined ? `net ${fmtKg(w.netKg)}` : <Pill tone="warning">In progress</Pill>}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </Section>
          )}
        </div>
      </div>
    </>
  );
}

function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section>
      <div className="mb-2 flex items-center gap-2">
        <h3 className="text-sm font-bold">{title}</h3>
        {action && <div className="ml-auto">{action}</div>}
      </div>
      {children}
    </section>
  );
}
