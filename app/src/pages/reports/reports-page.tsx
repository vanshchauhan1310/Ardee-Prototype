import { useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import { Download, FileText } from "lucide-react";
import { SearchInput } from "@/components/common/filters";
import { SimpleTable, type Column } from "@/components/common/simple-table";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { csvName, downloadCsv, toCsv } from "@/lib/csv";
import { cn } from "@/lib/utils";
import { useFilters } from "@/store/filters";
import {
  useAttendance,
  useDevices,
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
} from "@/store/selectors";
import { REPORTS, type AnyReport, type ReportCtx } from "./report-defs";
import { STOCK_REPORTS } from "./stock-report-defs";
import { useInventory, useOpsInventory } from "@/store/inventory";
import { canSeeSignal } from "../signals/signal-meta";

/** Requirements 5.10: nine reports, the top-bar date and site filters, a search, and a working CSV export. */
export function ReportsPage() {
  const { range, site, now, role, siteText, rangeText } = useFilters();
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState("");
  const vehicles = useVehicles();
  const people = usePeople();
  const devices = useDevices();
  const trips = useTrips();
  const attendance = useAttendance();
  const fuelEvents = useFuelEvents();
  const fuelDays = useFuelDays();
  const allSignals = useSignals();
  const wb = useWeighbridge();
  const vendors = useVendors();
  const th = useThresholds();
  const generatedAt = useGeneratedAt();
  const signals = useMemo(() => allSignals.filter((s) => canSeeSignal(role, s)), [allSignals, role]);

  const inventory = useInventory();
  const opsInventory = useOpsInventory();
  // The nine reports, then the stock reports this role may see.
  const reports: AnyReport[] = useMemo(() => [...REPORTS, ...(STOCK_REPORTS as AnyReport[])].filter((r) => !r.visible || r.visible(role.id)), [role]);
  const report = reports.find((r) => r.id === params.get("report")) ?? reports[0];
  const ctx: ReportCtx = { range, site, now: now.getTime(), generatedAt, vehicles, people, devices, trips, attendance, fuelEvents, fuelDays, signals, wb, vendors, th, inventory, opsInventory };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const rows = useMemo(() => report.rows(ctx), [report, range, site, generatedAt, vehicles, people, devices, trips, attendance, fuelEvents, fuelDays, signals, wb, th, inventory, opsInventory]);
  const needle = q.trim().toLowerCase();
  const shown = needle ? rows.filter((r) => report.columns.some((c) => String(c.value(r) ?? "").toLowerCase().includes(needle))) : rows;
  const summary = report.summary?.(shown, ctx);

  const columns: Column<unknown>[] = report.columns.map((c, i) => ({
    key: String(i),
    header: c.header,
    numeric: c.numeric,
    cell: (r) => {
      const v = c.value(r);
      return typeof v === "number" ? v.toLocaleString("en-IN") : (v ?? "");
    },
  }));

  const exportCsv = () =>
    downloadCsv(
      csvName(report.id),
      toCsv(
        report.columns.map((c) => ({ header: c.header, value: c.value })),
        shown,
        [`${report.title} report · ${siteText} · ${report.asOfNow ? "as of now" : rangeText}${needle ? ` · search "${q.trim()}"` : ""}`],
      ),
    );

  return (
    <>
      <PageHeader page="reports" />
      <div className="grid gap-6 p-6 lg:grid-cols-[260px_minmax(0,1fr)]">
        <nav aria-label="Reports" className="space-y-1">
          {reports.map((r) => (
            <button
              key={r.id}
              type="button"
              onClick={() => {
                setQ("");
                setParams({ report: r.id }, { replace: true });
              }}
              className={cn("w-full rounded-md border px-3 py-2 text-left transition-colors", r.id === report.id ? "border-ring bg-accent" : "bg-card hover:bg-accent/60")}
              aria-current={r.id === report.id ? "page" : undefined}
            >
              <div className="flex items-center gap-2 text-sm font-semibold">
                <FileText className="text-muted-foreground size-3.5" aria-hidden /> {r.title}
              </div>
              <div className="text-muted-foreground mt-0.5 text-xs">{r.description}</div>
            </button>
          ))}
        </nav>

        <section className="min-w-0 space-y-4">
          <div className="flex flex-wrap items-start gap-3">
            <div className="min-w-0">
              <h2 className="text-lg font-bold">{report.title}</h2>
              <p className="text-muted-foreground text-sm">{report.description}</p>
              <p className="text-muted-foreground text-xs">
                {siteText} · {report.asOfNow ? "as of now (the date range doesn't apply)" : rangeText}
              </p>
            </div>
            <div className="ml-auto flex items-center gap-2">
              <SearchInput value={q} onChange={setQ} placeholder="Filter rows" />
              <Button onClick={exportCsv} disabled={shown.length === 0}>
                <Download className="size-4" aria-hidden /> Export CSV ({shown.length.toLocaleString("en-IN")} {shown.length === 1 ? "row" : "rows"})
              </Button>
            </div>
          </div>
          {summary && (
            <div className="flex flex-wrap gap-2">
              {summary.map((s) => (
                <div key={s.label} className="bg-card rounded-md border px-3 py-1.5 text-sm">
                  <span className="text-muted-foreground mr-1.5 text-xs">{s.label}</span>
                  <span className="font-semibold tabular-nums">{s.value}</span>
                </div>
              ))}
            </div>
          )}
          <SimpleTable key={report.id} columns={columns} rows={shown} rowKey={(_, i) => String(i)} dense />
          <p className="text-muted-foreground text-xs">The export has every row, and its first line says the data is sample data.</p>
        </section>
      </div>
    </>
  );
}
