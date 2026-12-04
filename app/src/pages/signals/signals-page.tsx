import { useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import { Download } from "lucide-react";
import { SEVERITY_LABEL, SeverityBadge, SignalStatusBadge, STATUS_LABEL } from "@/components/common/badges";
import { FilterBar, FilterSelect, SearchInput } from "@/components/common/filters";
import { SimpleTable, type Column } from "@/components/common/simple-table";
import { StatCard, type Tone } from "@/components/common/stat-card";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import type { SignalCategory } from "@/config/roles";
import { getSite } from "@/config/sites";
import { SEVERITY_ORDER } from "@/data/signals";
import type { Severity, SignalStatus } from "@/data/types";
import { csvName, downloadCsv, toCsv } from "@/lib/csv";
import { fmtDateTime, fmtWhen } from "@/lib/format";
import { useFilters } from "@/store/filters";
import { inRange, inSite, useSignals, type SignalRow } from "@/store/selectors";
import { CATEGORY_META, ONGOING_TYPES, canSeeSignal } from "./signal-meta";
import { SignalSheet } from "./signal-sheet";

type StatusFilter = "active" | SignalStatus | "all";

const SEVERITIES: readonly Severity[] = ["critical", "high", "medium", "low"];
const SEVERITY_TILE_TONE: Record<Severity, Tone> = { critical: "danger", high: "high", medium: "warning", low: "info" };

/** Doc 5.7: one inbox for fuel, GPS, ANPR/weighbridge and attendance events. */
export function SignalsPage() {
  const { range, site, role, now, rangeText, siteText } = useFilters();
  const all = useSignals();
  const [params, setParams] = useSearchParams();
  const [category, setCategory] = useState<"all" | SignalCategory>("all");
  const [severity, setSeverity] = useState<"all" | Severity>("all");
  const [status, setStatus] = useState<StatusFilter>("active");
  const [sort, setSort] = useState<"newest" | "severity">("newest");
  const [q, setQ] = useState("");

  // What this role may see, in the site and date filters. Ongoing problems show whatever the date range.
  const scoped = useMemo(
    () =>
      all.filter(
        (s) =>
          canSeeSignal(role, s) &&
          inSite(s.siteId, site) &&
          (inRange(s.time, range) || (ONGOING_TYPES.has(s.type) && s.status !== "resolved")),
      ),
    [all, role, site, range],
  );

  const active = useMemo(() => scoped.filter((s) => s.status !== "resolved"), [scoped]);
  const bySeverity = useMemo(() => {
    const c: Record<Severity, number> = { critical: 0, high: 0, medium: 0, low: 0 };
    for (const s of active) c[s.severity]++;
    return c;
  }, [active]);

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase().replace(/\s+/g, "");
    const list = scoped.filter(
      (s) =>
        (category === "all" || s.category === category) &&
        (severity === "all" || s.severity === severity) &&
        (status === "all" || (status === "active" ? s.status !== "resolved" : s.status === status)) &&
        (!needle || s.subject.label.toLowerCase().replace(/\s+/g, "").includes(needle) || s.title.toLowerCase().includes(q.trim().toLowerCase())),
    );
    return sort === "severity" ? [...list].sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || b.time - a.time) : list;
  }, [scoped, category, severity, status, q, sort]);

  const openId = params.get("signal");
  const open = openId ? all.find((s) => s.id === openId) : undefined;
  const openSignal = (id: string | null) =>
    setParams(
      (p) => {
        if (id) p.set("signal", id);
        else p.delete("signal");
        return p;
      },
      { replace: true },
    );

  const columns: Column<SignalRow>[] = [
    { key: "time", header: "Time", cell: (s) => <span className="whitespace-nowrap tabular-nums">{fmtWhen(s.time, now.getTime())}</span> },
    {
      key: "cat",
      header: "Category",
      cell: (s) => {
        const C = CATEGORY_META[s.category];
        return (
          <span className="text-muted-foreground flex items-center gap-1.5 text-xs whitespace-nowrap">
            <C.icon className="size-3.5" aria-hidden /> {C.label}
          </span>
        );
      },
    },
    {
      key: "event",
      header: "Event",
      cell: (s) => (
        <div className="max-w-[340px]">
          <div className="font-medium">{s.title}</div>
          <div className="text-muted-foreground truncate text-xs" title={s.detail}>
            {s.detail}
          </div>
        </div>
      ),
    },
    { key: "subject", header: "Vehicle / person", cell: (s) => <span className="whitespace-nowrap">{s.subject.label}</span> },
    { key: "site", header: "Site / hub", cell: (s) => <span className="whitespace-nowrap">{getSite(s.siteId).name}</span> },
    { key: "sev", header: "Severity", cell: (s) => <SeverityBadge severity={s.severity} /> },
    { key: "status", header: "Status", cell: (s) => <SignalStatusBadge status={s.status} /> },
    {
      key: "action",
      header: <span className="sr-only">Action</span>,
      cell: (s) => (
        <Button
          variant="ghost"
          size="sm"
          onClick={(e) => {
            e.stopPropagation();
            openSignal(s.id);
          }}
        >
          {s.status === "open" ? "Review" : "View"}
        </Button>
      ),
    },
  ];

  const exportCsv = () =>
    downloadCsv(
      csvName("signals"),
      toCsv(
        [
          { header: "Time", value: (s: SignalRow) => fmtDateTime(s.time) },
          { header: "Category", value: (s) => CATEGORY_META[s.category].label },
          { header: "Event", value: (s) => s.title },
          { header: "Vehicle / person", value: (s) => s.subject.label },
          { header: "Site / hub", value: (s) => getSite(s.siteId).name },
          { header: "Severity", value: (s) => SEVERITY_LABEL[s.severity] },
          { header: "Status", value: (s) => STATUS_LABEL[s.status] },
          { header: "Detail", value: (s) => s.detail },
        ],
        rows,
        [`Signals · ${siteText} · ${rangeText}`],
      ),
    );

  const categoryOptions = [
    { value: "all" as const, label: "All" },
    ...role.signalCategories.map((c) => ({ value: c, label: CATEGORY_META[c].label })),
  ];

  return (
    <>
      <PageHeader
        page="signals"
        actions={
          <Button variant="outline" size="sm" onClick={exportCsv}>
            <Download className="size-4" aria-hidden /> Export CSV
          </Button>
        }
      />
      <div className="space-y-4 p-6">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-6">
          {SEVERITIES.map((sev) => (
            <StatCard
              key={sev}
              label={`${SEVERITY_LABEL[sev]} · needs action`}
              value={bySeverity[sev]}
              tone={bySeverity[sev] > 0 ? SEVERITY_TILE_TONE[sev] : "neutral"}
              hint={`${SEVERITY_LABEL[sev]} signals open or acknowledged, in the range plus ongoing ones.`}
              active={severity === sev}
              onClick={() => {
                setSeverity(severity === sev ? "all" : sev);
                setStatus("active");
              }}
            />
          ))}
          <StatCard label="Open" value={scoped.filter((s) => s.status === "open").length} hint="Signals no one has looked at yet." active={status === "open"} onClick={() => setStatus(status === "open" ? "active" : "open")} />
          <StatCard
            label="Acknowledged"
            value={scoped.filter((s) => s.status === "acknowledged").length}
            hint="Signals someone is looking at, not yet resolved."
            active={status === "acknowledged"}
            onClick={() => setStatus(status === "acknowledged" ? "active" : "acknowledged")}
          />
        </div>

        <FilterBar>
          <FilterSelect label="Category" value={category} onChange={setCategory} options={categoryOptions} />
          <FilterSelect
            label="Severity"
            value={severity}
            onChange={setSeverity}
            options={[{ value: "all", label: "All" }, ...SEVERITIES.map((s) => ({ value: s, label: SEVERITY_LABEL[s] }))]}
          />
          <FilterSelect
            label="Status"
            value={status}
            onChange={setStatus}
            options={[
              { value: "active", label: "Needs action" },
              { value: "open", label: "Open" },
              { value: "acknowledged", label: "Acknowledged" },
              { value: "resolved", label: "Resolved" },
              { value: "all", label: "All" },
            ]}
          />
          <FilterSelect
            label="Sort"
            value={sort}
            onChange={setSort}
            options={[
              { value: "newest", label: "Newest first" },
              { value: "severity", label: "Most severe first" },
            ]}
          />
          <SearchInput value={q} onChange={setQ} placeholder="Search vehicle, person, event" />
          <span className="text-muted-foreground ml-auto text-xs">
            {rows.length.toLocaleString("en-IN")} of {scoped.length.toLocaleString("en-IN")} events
          </span>
        </FilterBar>

        <SimpleTable columns={columns} rows={rows} rowKey={(s) => s.id} onRowClick={(s) => openSignal(s.id)} selectedKey={openId ?? undefined} />
        <p className="text-muted-foreground text-xs">
          Informational events (plate recognised, checked in/out, ignition on) are kept for today and closed automatically. Problems that are still going on (a device
          offline, a weighment left open) show whatever the date range.
        </p>
      </div>
      <SignalSheet signal={open} onClose={() => openSignal(null)} />
    </>
  );
}
