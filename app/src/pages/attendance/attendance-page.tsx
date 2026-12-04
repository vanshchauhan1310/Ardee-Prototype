import { useMemo, useState } from "react";
import { Route, Routes, useSearchParams } from "react-router";
import { AlertTriangle, Download, UserPlus } from "lucide-react";
import { Pill } from "@/components/common/badges";
import { useCanDelete } from "@/components/common/confirm-delete";
import { FilterBar, FilterSelect, SearchInput } from "@/components/common/filters";
import { SimpleTable, type Column } from "@/components/common/simple-table";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { getSite, SITES, type SiteId } from "@/config/sites";
import { SHIFT_HOURS } from "@/data/attendance";
import type { AttendanceRecord, AttendanceStatus, Device, Person, PersonCategory, Shift } from "@/data/types";
import { csvName, downloadCsv, toCsv, type CsvColumn } from "@/lib/csv";
import { fmtAgo, fmtDate, fmtDateTime, fmtNum, fmtTime, fmtWhen } from "@/lib/format";
import { useFilters } from "@/store/filters";
import { inSite, useAttendance, useDevices, useGeneratedAt, usePeople } from "@/store/selectors";
import {
  ATT_STATUS_LABEL,
  ATT_STATUS_ORDER,
  ATT_STATUS_TONE,
  CATEGORY_LABEL,
  EXCEPTION_LABEL,
  PAST_STATUSES,
  TODAY_STATUSES,
  attendanceKpis,
  countStatuses,
  kpiStatusItems,
  deviceLastSync,
  inDayRange,
  recordExceptions,
  type ExceptionKind,
} from "./attendance-meta";
import { AttendanceTree } from "./attendance-tree";
import { DeletePersonDialog } from "./delete-person-dialog";
import { AttendanceKpiPanel } from "./attendance-kpi-panel";
import { PersonFormDialog } from "./person-form-dialog";
import { PersonHistorySheet } from "./person-history-sheet";
import { LegacyProfileRedirect } from "../people/people-page";

type Tab = "people" | "grouped" | "exceptions" | "devices";
type StatusFilter = "all" | AttendanceStatus | "pending_sync";

export interface Row {
  rec: AttendanceRecord;
  person: Person;
}

interface ExceptionRow extends Row {
  kind: ExceptionKind;
}

interface DeviceRow {
  siteId: SiteId;
  device?: Device;
  lastSync?: number;
  registered: number;
  punchesToday: number;
  pending: number;
}

const SHIFTS: readonly Shift[] = ["general", "A", "B", "D"];

/** Attendance. Old profile links (/attendance/people/:id) move to /people/:id. */
export function AttendancePage() {
  return (
    <Routes>
      <Route index element={<AttendanceMain />} />
      <Route path="people/:personId" element={<LegacyProfileRedirect />} />
      <Route path="*" element={<AttendanceMain />} />
    </Routes>
  );
}

/** Doc 5.6: employee and third-party check-in / check-out monitoring, from one device per hub. */
function AttendanceMain() {
  const { range, site, now, rangeText, siteText } = useFilters();
  const nowMs = now.getTime();
  const generatedAt = useGeneratedAt();
  const people = usePeople();
  const attendance = useAttendance();
  const devices = useDevices();
  const [params, setParams] = useSearchParams();
  const [adding, setAdding] = useState(false);
  const [deleting, setDeleting] = useState<Person | null>(null);
  const canDelete = useCanDelete();
  const [tab, setTab] = useState<Tab>((params.get("tab") as Tab) ?? "people");
  const [category, setCategory] = useState<"all" | PersonCategory>("all");
  const [shift, setShift] = useState<"all" | Shift>("all");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [q, setQ] = useState("");

  const setParam = (key: string, value: string | null) =>
    setParams(
      (p) => {
        if (value) p.set(key, value);
        else p.delete(key);
        return p;
      },
      { replace: true },
    );

  // Local hub filter lives in the URL (/attendance?hub=unit-4), inside the global site filter.
  const hubParam = params.get("hub");
  const hub: "all" | SiteId = hubParam && SITES.some((s) => s.id === hubParam) ? (hubParam as SiteId) : "all";
  const hubOutsideSite = hub !== "all" && !inSite(hub, site);
  const inHubScope = (id: SiteId) => inSite(id, site) && (hub === "all" || id === hub);

  const peopleById = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);

  // People in scope (registered): site, hub, category and shift filters.
  const scopedPeople = useMemo(
    () => people.filter((p) => inHubScope(p.hubId) && (category === "all" || p.category === category) && (shift === "all" || p.shift === shift)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [people, site, hub, category, shift],
  );
  const scopedIds = useMemo(() => new Set(scopedPeople.map((p) => p.id)), [scopedPeople]);

  // Records for those people on the days in range, matching the search. Tiles count these; the status filter narrows the lists.
  const scoped: Row[] = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return attendance
      .filter((r) => scopedIds.has(r.personId) && inDayRange(r, range))
      .map((rec) => ({ rec, person: peopleById.get(rec.personId)! }))
      .filter((r) => !needle || r.person.name.toLowerCase().includes(needle) || r.person.id.toLowerCase().includes(needle) || r.person.company.toLowerCase().includes(needle))
      .sort((a, b) => b.rec.dayStart - a.rec.dayStart || a.person.name.localeCompare(b.person.name));
  }, [attendance, scopedIds, range, peopleById, q]);
  const counts = useMemo(() => countStatuses(scoped.map((r) => r.rec)), [scoped]);
  const kpis = useMemo(() => attendanceKpis(scoped.map((r) => r.rec), scopedPeople), [scoped, scopedPeople]);
  const dayCount = useMemo(() => new Set(scoped.map((r) => r.rec.day)).size, [scoped]);
  const multiDay = dayCount > 1;
  const todayStart = startOfToday(generatedAt);
  const hasToday = range.to.getTime() >= todayStart;
  const hasPast = range.from.getTime() < todayStart;
  const unit = multiDay ? "person-days" : "people";

  const rows = useMemo(
    () => scoped.filter((r) => status === "all" || (status === "pending_sync" ? r.rec.pendingSync : r.rec.status === status)),
    [scoped, status],
  );

  const exceptions: ExceptionRow[] = useMemo(() => scoped.flatMap((r) => recordExceptions(r.rec).map((kind) => ({ ...r, kind }))), [scoped]);

  const attendanceDevices = useMemo(() => devices.filter((d) => d.type === "attendance"), [devices]);
  const deviceRows: DeviceRow[] = useMemo(
    () =>
      SITES.filter((s) => inHubScope(s.id)).map((s) => {
        const device = attendanceDevices.find((d) => d.siteId === s.id);
        const hubRecs = attendance.filter((r) => r.hubId === s.id);
        const today = startOfToday(generatedAt);
        return {
          siteId: s.id,
          device,
          lastSync: device ? deviceLastSync(device, nowMs, generatedAt) : undefined,
          registered: people.filter((p) => p.hubId === s.id).length,
          punchesToday: hubRecs.filter((r) => r.dayStart === today).reduce((n, r) => n + (r.checkIn !== undefined ? 1 : 0) + (r.checkOut !== undefined ? 1 : 0), 0),
          pending: hubRecs.filter((r) => r.pendingSync && inDayRange(r, range)).length,
        };
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [attendanceDevices, attendance, people, site, hub, nowMs, generatedAt, range],
  );
  const offlineDevices = deviceRows.filter((d) => d.device?.status === "offline");

  const openPerson = params.get("person");

  const reconcileParts = ATT_STATUS_ORDER.filter((s) => s !== "leave" && s !== "weekly_off" && (TODAY_STATUSES.has(s) ? hasToday : PAST_STATUSES.has(s) ? hasPast : true));
  const reconciled = reconcileParts.reduce((n, s) => n + counts.byStatus[s], 0);

  const pickStatus = (s: StatusFilter) => {
    setStatus((cur) => (cur === s ? "all" : s));
    setTab((t) => (t === "grouped" ? t : "people"));
  };

  const statusCell = (rec: AttendanceRecord) => (
    <div className="flex flex-wrap items-center gap-1">
      <Pill tone={ATT_STATUS_TONE[rec.status]}>{ATT_STATUS_LABEL[rec.status]}</Pill>
      {rec.pendingSync && <Pill tone="high">Pending sync</Pill>}
    </div>
  );

  const columns: Column<Row>[] = [
    ...(multiDay ? [{ key: "day", header: "Day", cell: (r: Row) => <span className="whitespace-nowrap">{fmtDate(r.rec.dayStart)}</span> }] : []),
    {
      key: "name",
      header: "Name",
      cell: (r) => (
        <div>
          <div className="font-medium">{r.person.name}</div>
          <div className="text-muted-foreground text-xs">{r.person.role}</div>
        </div>
      ),
    },
    { key: "id", header: "Employee / vendor ID", cell: (r) => <span className="font-mono text-xs">{r.person.id}</span> },
    { key: "cat", header: "Category", cell: (r) => <Pill tone={r.person.category === "employee" ? "info" : "warning"} dot={false}>{CATEGORY_LABEL[r.person.category]}</Pill> },
    { key: "co", header: "Company / vendor", cell: (r) => <span className="text-xs">{r.person.company}</span> },
    { key: "hub", header: "Hub", cell: (r) => getSite(r.rec.hubId).name },
    { key: "shift", header: "Shift", cell: (r) => <span className="text-xs whitespace-nowrap">{SHIFT_HOURS[r.rec.shift].label}</span> },
    { key: "in", header: "Check-in", numeric: true, cell: (r) => (r.rec.checkIn !== undefined ? fmtTime(r.rec.checkIn) : "–") },
    { key: "out", header: "Check-out", numeric: true, cell: (r) => (r.rec.checkOut !== undefined ? fmtTime(r.rec.checkOut) : "–") },
    { key: "status", header: "Status", cell: (r) => statusCell(r.rec) },
    {
      key: "act",
      header: <span className="sr-only">Actions</span>,
      cell: (r) =>
        canDelete ? (
          <Button variant="ghost" size="sm" className="text-status-danger" aria-label={`Delete ${r.person.name}`} onClick={(e) => (e.stopPropagation(), setDeleting(r.person))}>
            Delete
          </Button>
        ) : null,
    },
  ];

  const exceptionDetail = (r: ExceptionRow): string => {
    if (r.kind === "device_offline") {
      const d = attendanceDevices.find((x) => x.id === r.rec.deviceId);
      const since = d ? deviceLastSync(d, nowMs, generatedAt) : undefined;
      return `${r.rec.deviceId} offline${since ? ` since ${fmtWhen(since, nowMs)}` : ""}; punches after that have not synced yet`;
    }
    if (r.kind === "missed_check_out") return `Checked in ${r.rec.checkIn !== undefined ? fmtTime(r.rec.checkIn) : "–"}, no check-out`;
    return `Checked out ${r.rec.checkOut !== undefined ? fmtTime(r.rec.checkOut) : "–"}, no check-in`;
  };

  const exceptionColumns: Column<ExceptionRow>[] = [
    { key: "day", header: "Day", cell: (r) => <span className="whitespace-nowrap">{fmtDate(r.rec.dayStart)}</span> },
    {
      key: "name",
      header: "Person",
      cell: (r) => (
        <div>
          <div className="font-medium">{r.person.name}</div>
          <div className="text-muted-foreground font-mono text-xs">{r.person.id}</div>
        </div>
      ),
    },
    { key: "cat", header: "Category", cell: (r) => CATEGORY_LABEL[r.person.category] },
    { key: "hub", header: "Hub", cell: (r) => getSite(r.rec.hubId).name },
    { key: "kind", header: "Exception", cell: (r) => <Pill tone={r.kind === "device_offline" ? "high" : "warning"}>{EXCEPTION_LABEL[r.kind]}</Pill> },
    { key: "detail", header: "Detail", cell: (r) => <span className="text-xs">{exceptionDetail(r)}</span> },
    { key: "status", header: "Recorded status", cell: (r) => statusCell(r.rec) },
  ];

  const deviceColumns: Column<DeviceRow>[] = [
    {
      key: "hub",
      header: "Hub",
      cell: (d) => (
        <div>
          <div className="font-medium">{getSite(d.siteId).name}</div>
          <div className="text-muted-foreground text-xs">{getSite(d.siteId).location}</div>
        </div>
      ),
    },
    { key: "id", header: "Device ID", cell: (d) => <span className="font-mono text-xs">{d.device?.id ?? "–"}</span> },
    { key: "model", header: "Model", cell: (d) => <span className="text-xs">{d.device?.model ?? "No device"}</span> },
    {
      key: "status",
      header: "Connectivity",
      cell: (d) => (d.device ? <Pill tone={d.device.status === "online" ? "success" : "danger"}>{d.device.status === "online" ? "Online" : "Offline"}</Pill> : "–"),
    },
    {
      key: "sync",
      header: "Last sync",
      cell: (d) =>
        d.lastSync !== undefined ? (
          <div className="whitespace-nowrap">
            <div>{fmtWhen(d.lastSync, nowMs)}</div>
            <div className="text-muted-foreground text-xs">{fmtAgo(d.lastSync, nowMs)}</div>
          </div>
        ) : (
          "–"
        ),
    },
    { key: "reg", header: "Registered", numeric: true, cell: (d) => d.registered },
    { key: "punch", header: "Punches today", numeric: true, cell: (d) => d.punchesToday },
    { key: "pending", header: "Pending sync", numeric: true, cell: (d) => (d.pending ? <span className="text-status-high font-semibold">{d.pending}</span> : "–") },
  ];

  const exportCsv = () => {
    const meta = [`Attendance · ${siteText}${hub !== "all" ? ` · hub ${getSite(hub).name}` : ""} · ${rangeText}`];
    if (tab === "devices") {
      const cols: CsvColumn<DeviceRow>[] = [
        { header: "Hub", value: (d) => getSite(d.siteId).name },
        { header: "Device ID", value: (d) => d.device?.id },
        { header: "Model", value: (d) => d.device?.model },
        { header: "Connectivity", value: (d) => d.device?.status },
        { header: "Last sync", value: (d) => (d.lastSync !== undefined ? fmtDateTime(d.lastSync) : "") },
        { header: "Registered people", value: (d) => d.registered },
        { header: "Punches today", value: (d) => d.punchesToday },
        { header: "Pending sync records", value: (d) => d.pending },
      ];
      downloadCsv(csvName("attendance-devices"), toCsv(cols, deviceRows, meta));
      return;
    }
    if (tab === "exceptions") {
      const cols: CsvColumn<ExceptionRow>[] = [
        { header: "Day", value: (r) => r.rec.day },
        { header: "Name", value: (r) => r.person.name },
        { header: "ID", value: (r) => r.person.id },
        { header: "Category", value: (r) => CATEGORY_LABEL[r.person.category] },
        { header: "Hub", value: (r) => getSite(r.rec.hubId).name },
        { header: "Exception", value: (r) => EXCEPTION_LABEL[r.kind] },
        { header: "Detail", value: (r) => exceptionDetail(r) },
        { header: "Recorded status", value: (r) => ATT_STATUS_LABEL[r.rec.status] },
      ];
      downloadCsv(csvName("attendance-exceptions"), toCsv(cols, exceptions, meta));
      return;
    }
    downloadCsv(csvName("attendance"), toCsv(ROW_CSV, rows, meta));
  };

  const hubOptions = [
    { value: "all", label: "All hubs" },
    ...SITES.filter((s) => inSite(s.id, site) || s.id === hub).map((s) => ({ value: s.id, label: `${s.name} · ${s.location}` })),
  ];
  const statusOptions: { value: StatusFilter; label: string }[] = [
    { value: "all", label: "All" },
    ...ATT_STATUS_ORDER.map((s) => ({ value: s as StatusFilter, label: ATT_STATUS_LABEL[s] })),
    { value: "pending_sync", label: "Pending sync" },
  ];

  return (
    <>
      <PageHeader
        page="attendance"
        actions={
          <>
            <Button size="sm" onClick={() => setAdding(true)}>
              <UserPlus className="size-4" aria-hidden /> Add person
            </Button>
            <Button variant="outline" size="sm" onClick={exportCsv}>
              <Download className="size-4" aria-hidden /> Export CSV
            </Button>
          </>
        }
      />
      <PersonFormDialog
        open={adding}
        onOpenChange={setAdding}
        defaultHub={site === "all" ? undefined : site}
        onSaved={(id) => setParams((p) => (p.set("person", id), p), { replace: true })}
      />
      <DeletePersonDialog person={deleting} onClose={() => setDeleting(null)} />
      <div className="space-y-4 p-6">
        {offlineDevices.length > 0 && (
          <div className="border-status-high/40 bg-status-high-soft flex items-start gap-2 rounded-md border px-3 py-2 text-sm" role="status">
            <AlertTriangle className="text-status-high mt-0.5 size-4 shrink-0" aria-hidden />
            <div>
              {offlineDevices.map((d) => (
                <div key={d.siteId}>
                  <span className="font-semibold">
                    {d.device!.id} at {getSite(d.siteId).name} is offline
                  </span>
                  {d.lastSync !== undefined && <> since {fmtWhen(d.lastSync, nowMs)}</>}. Punches made after that are held on the device and show as{" "}
                  <span className="font-semibold">pending sync</span>
                  {d.pending > 0 && <> ({d.pending} records in this range)</>}.{" "}
                  <button type="button" className="underline underline-offset-2" onClick={() => pickStatus("pending_sync")}>
                    Show them
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        <AttendanceKpiPanel
          title="People attendance"
          subtitle={multiDay ? `Person-days over ${dayCount} days` : ""}
          k={kpis}
          items={kpiStatusItems(kpis, { today: hasToday, past: hasPast })}
          unit={unit}
          active={tab === "exceptions" ? "exceptions" : status === "all" ? "all" : status === "pending_sync" ? "exceptions" : status}
          onPick={(key) => (key === "exceptions" ? setTab("exceptions") : pickStatus(key))}
          onAll={() => (setStatus("all"), setTab((t) => (t === "exceptions" ? "people" : t)))}
        />

        <p className={reconciled === counts.rostered ? "text-muted-foreground text-xs" : "text-status-danger text-xs"}>
          {reconciled === counts.rostered ? "✓ The statuses add up to the rostered total." : `The statuses add up to ${fmtNum(reconciled)}, not the ${fmtNum(counts.rostered)} rostered.`} Attendance comes from the hub
          attendance devices, separate from vehicle GPS.
        </p>

        {hubOutsideSite && (
          <p className="text-status-warning text-sm">
            {getSite(hub).name} is outside the site filter ({siteText}), so nothing is shown.{" "}
            <button type="button" className="underline" onClick={() => setParam("hub", null)}>
              Clear the hub filter
            </button>
          </p>
        )}

        <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)}>
          <div className="flex flex-wrap items-center gap-2">
            <TabsList>
              <TabsTrigger value="people">People ({rows.length})</TabsTrigger>
              <TabsTrigger value="grouped">Grouped</TabsTrigger>
              <TabsTrigger value="exceptions">Exceptions ({exceptions.length})</TabsTrigger>
              <TabsTrigger value="devices">Devices ({deviceRows.length})</TabsTrigger>
            </TabsList>
            <FilterBar>
              <FilterSelect
                label="Category"
                value={category}
                onChange={setCategory}
                options={[
                  { value: "all", label: "All" },
                  { value: "employee", label: "Employee" },
                  { value: "third_party", label: "Third Party" },
                ]}
              />
              <FilterSelect label="Hub" value={hub} onChange={(v) => setParam("hub", v === "all" ? null : v)} options={hubOptions} />
              <FilterSelect label="Shift" value={shift} onChange={setShift} options={[{ value: "all", label: "All" }, ...SHIFTS.map((s) => ({ value: s, label: SHIFT_HOURS[s].label }))]} />
              {(tab === "people" || tab === "grouped") && <FilterSelect label="Status" value={status} onChange={setStatus} options={statusOptions} />}
              {tab !== "devices" && <SearchInput value={q} onChange={setQ} placeholder="Search name, ID or company" />}
            </FilterBar>
          </div>
          <TabsContent value="people" className="mt-3">
            <SimpleTable
              columns={columns}
              rows={rows}
              rowKey={(r) => r.rec.id}
              onRowClick={(r) => setParam("person", r.person.id)}
              empty="No attendance records for these filters."
            />
          </TabsContent>
          <TabsContent value="grouped" className="mt-3">
            <AttendanceTree
              rows={rows}
              statuses={reconcileParts}
              showTimes={!multiDay}
              onPerson={(id) => setParam("person", id)}
              onDeletePerson={canDelete ? setDeleting : undefined}
              footer={
                <p className="text-muted-foreground text-xs">
                  Grouped from each person's hub, category, department (employees) or company (third party). Counts are {unit}; the total row equals the tiles above
                  {status !== "all" ? " for the selected status" : ""}.
                </p>
              }
            />
          </TabsContent>
          <TabsContent value="exceptions" className="mt-3 space-y-2">
            <SimpleTable columns={exceptionColumns} rows={exceptions} rowKey={(r) => `${r.rec.id}:${r.kind}`} onRowClick={(r) => setParam("person", r.person.id)} empty="No exceptions for these filters." />
            <p className="text-muted-foreground text-xs">
              Missed check-in: a check-out with no check-in. Missed check-out: a check-in with no check-out by the end of the day. Pending sync: the hub's device is
              offline, so punches made since it went offline haven't reached the platform yet.
            </p>
          </TabsContent>
          <TabsContent value="devices" className="mt-3 space-y-2">
            <SimpleTable columns={deviceColumns} rows={deviceRows} rowKey={(d) => d.siteId} onRowClick={(d) => (setParam("hub", d.siteId), setTab("people"))} />
            <p className="text-muted-foreground text-xs">One attendance device per hub. Click a hub to see its people.</p>
          </TabsContent>
        </Tabs>
      </div>
      <PersonHistorySheet personId={openPerson} onClose={() => setParam("person", null)} />
    </>
  );
}

function startOfToday(generatedAt: number): number {
  const d = new Date(generatedAt);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export const ROW_CSV: CsvColumn<Row>[] = [
  { header: "Day", value: (r) => r.rec.day },
  { header: "Name", value: (r) => r.person.name },
  { header: "Employee / vendor ID", value: (r) => r.person.id },
  { header: "Category", value: (r) => CATEGORY_LABEL[r.person.category] },
  { header: "Company / vendor", value: (r) => r.person.company },
  { header: "Hub", value: (r) => getSite(r.rec.hubId).name },
  { header: "Shift", value: (r) => SHIFT_HOURS[r.rec.shift].label },
  { header: "Check-in", value: (r) => (r.rec.checkIn !== undefined ? fmtTime(r.rec.checkIn) : "") },
  { header: "Check-out", value: (r) => (r.rec.checkOut !== undefined ? fmtTime(r.rec.checkOut) : "") },
  { header: "Status", value: (r) => ATT_STATUS_LABEL[r.rec.status] },
  { header: "Pending sync", value: (r) => (r.rec.pendingSync ? "Yes" : "") },
  { header: "Device", value: (r) => r.rec.deviceId },
];
