import { useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import { Download } from "lucide-react";
import { Pill } from "@/components/common/badges";
import { FilterBar, FilterSelect, SearchInput } from "@/components/common/filters";
import { PlateImage, PlateText } from "@/components/common/plate";
import { SimpleTable, type Column } from "@/components/common/simple-table";
import { StatCard } from "@/components/common/stat-card";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { getSite } from "@/config/sites";
import { formatPlate, normalizePlate } from "@/data/plates";
import type { PlateClass } from "@/data/types";
import { CLASS_LABEL, EXCEPTION_LABEL, WEIGHBRIDGE_SITES, type DetectionView, type WeighbridgeSite, type WeighmentView } from "@/data/weighbridge";
import { csvName, downloadCsv, toCsv } from "@/lib/csv";
import { fmtDateTime, fmtKg, fmtNum, fmtWhen, pct } from "@/lib/format";
import { useFilters } from "@/store/filters";
import { inRange, inSite, useVendors, useWeighbridge } from "@/store/selectors";
import { LiveFeedTab } from "./live-feed-tab";
import { RecordSheet } from "./record-sheets";
import { TagDialog } from "./tag-dialog";
import { ClassPill, ExceptionPills, StatusPill, weightRole } from "./wb-common";

type Tab = "live" | "weighments" | "detections" | "exceptions";

/** Doc 5.9: ANPR recognition and weighbridge transactions, plus the simulated live feed. */
export function WeighbridgePage() {
  const { range, site, now, siteText, rangeText } = useFilters();
  const nowMs = now.getTime();
  const wb = useWeighbridge();
  const vendors = useVendors();
  const [params, setParams] = useSearchParams();
  const ticketParam = params.get("ticket");
  const detectionParam = params.get("detection");
  const [tab, setTab] = useState<Tab>((params.get("tab") as Tab) ?? (ticketParam ? "weighments" : "live"));
  const [cls, setCls] = useState<"all" | PlateClass>("all");
  const [direction, setDirection] = useState<"all" | "inward" | "outward">("all");
  const [status, setStatus] = useState<"all" | "completed" | "in_progress" | "exceptions">("all");
  const [detStatus, setDetStatus] = useState<"all" | "recognised" | "failed" | "corrected">("all");
  const [q, setQ] = useState("");
  const [tagging, setTagging] = useState<{ plate: string; siteId: WeighbridgeSite; tare?: number } | null>(null);

  const setParam = (key: "ticket" | "detection", value: string | null) =>
    setParams(
      (p) => {
        p.delete("ticket");
        p.delete("detection");
        if (value) p.set(key, value);
        return p;
      },
      { replace: true },
    );

  const needle = normalizePlate(q);
  const weighments = useMemo(() => wb.weighments.filter((w) => inSite(w.siteId, site) && inRange(w.first.time, range)), [wb, site, range]);
  const detections = useMemo(() => wb.detections.filter((d) => inSite(d.siteId, site) && inRange(d.time, range)), [wb, site, range]);

  const completed = weighments.filter((w) => w.status === "completed");
  const netOut = completed.filter((w) => w.direction === "outward").reduce((s, w) => s + (w.netKg ?? 0), 0);
  const netIn = completed.filter((w) => w.direction === "inward").reduce((s, w) => s + (w.netKg ?? 0), 0);
  const recognised = detections.filter((d) => d.status === "recognised" && !d.suggestion).length;
  const withExceptions = weighments.filter((w) => w.exceptions.length > 0);
  const toFix = detections.filter((d) => d.status === "failed" || d.suggestion);
  const unregistered = useMemo(() => {
    const by = new Map<string, { plate: string; siteId: WeighbridgeSite; visits: number; last: number; tare?: number }>();
    for (const w of weighments) {
      if (w.cls !== "unregistered" || !w.plate) continue;
      const e = by.get(w.plate);
      const tare = w.direction === "outward" ? w.first.kg : w.second?.kg;
      if (e) {
        e.visits++;
        if (w.first.time > e.last) e.last = w.first.time;
      } else by.set(w.plate, { plate: w.plate, siteId: w.siteId as WeighbridgeSite, visits: 1, last: w.first.time, tare });
    }
    return [...by.values()].sort((a, b) => b.last - a.last);
  }, [weighments]);

  const shownWeighments = weighments.filter(
    (w) =>
      (cls === "all" || w.cls === cls) &&
      (direction === "all" || w.direction === direction) &&
      (status === "all" || (status === "exceptions" ? w.exceptions.length > 0 : w.status === status)) &&
      (!needle || w.plate.includes(needle) || w.id.includes(q.trim().toUpperCase())),
  );
  const shownDetections = detections.filter(
    (d) => (detStatus === "all" || d.status === detStatus) && (cls === "all" || d.cls === cls) && (!needle || d.plate.includes(needle) || d.plateRead.includes(needle)),
  );

  const vendorName = (id?: string) => vendors.find((v) => v.id === id)?.name;
  const weighmentColumns: Column<WeighmentView>[] = [
    { key: "id", header: "Ticket", cell: (w) => <span className="font-mono text-xs whitespace-nowrap">{w.id}</span> },
    { key: "in", header: "In", cell: (w) => <span className="whitespace-nowrap">{fmtWhen(w.first.time, nowMs)}</span> },
    { key: "plate", header: "Vehicle", cell: (w) => <PlateText plate={w.plate} /> },
    { key: "cls", header: "Class", cell: (w) => <ClassPill cls={w.plate ? w.cls : "unread"} /> },
    { key: "vendor", header: "Vendor", cell: (w) => <span className="text-xs">{vendorName(w.vendorId) ?? "–"}</span> },
    { key: "site", header: "Site", cell: (w) => getSite(w.siteId).name },
    { key: "dir", header: "Direction", cell: (w) => (w.direction === "outward" ? "Outward" : "Inward") },
    { key: "tare", header: "Tare", numeric: true, cell: (w) => (w.tareKg !== undefined ? fmtKg(w.tareKg) : "–") },
    { key: "gross", header: "Gross", numeric: true, cell: (w) => (w.grossKg !== undefined ? fmtKg(w.grossKg) : "–") },
    { key: "net", header: "Net", numeric: true, cell: (w) => (w.netKg !== undefined ? <b>{fmtKg(w.netKg)}</b> : "–") },
    { key: "out", header: "Out", cell: (w) => (w.second ? <span className="whitespace-nowrap">{fmtWhen(w.second.time, nowMs)}</span> : "–") },
    { key: "status", header: "Status", cell: (w) => <StatusPill w={w} /> },
    { key: "ex", header: "Exceptions", cell: (w) => <ExceptionPills exceptions={w.exceptions} /> },
  ];
  const detectionColumns: Column<DetectionView>[] = [
    { key: "t", header: "Time", cell: (d) => <span className="whitespace-nowrap">{fmtWhen(d.time, nowMs)}</span> },
    { key: "cam", header: "Camera", cell: (d) => <span className="text-xs">{d.cameraId}</span> },
    { key: "img", header: "Plate image", cell: (d) => <PlateImage plate={d.plate || d.plateRead || "TS00XX0000"} width={120} blur={!d.plate} /> },
    { key: "read", header: "Read", cell: (d) => <span className="font-mono text-xs">{d.plateRead ? formatPlate(d.plateRead) : "—"}</span> },
    { key: "conf", header: "Confidence", numeric: true, cell: (d) => `${Math.round(d.confidence * 100)}%` },
    { key: "cls", header: "Class", cell: (d) => <ClassPill cls={d.cls} /> },
    {
      key: "st",
      header: "Recognition",
      cell: (d) =>
        d.status === "failed" ? <Pill tone="danger">Failed</Pill> : d.suggestion ? <Pill tone="warning">Check: {formatPlate(d.suggestion)}?</Pill> : d.status === "corrected" ? <Pill tone="info">Corrected</Pill> : <Pill tone="success">Recognised</Pill>,
    },
    { key: "link", header: "Ticket", cell: (d) => (d.linkedWeighmentId ? <span className="font-mono text-xs">{d.linkedWeighmentId}</span> : <span className="text-muted-foreground text-xs">no weighment</span>) },
  ];

  const exportCsv = () => {
    const meta = [`Weighbridge · ${siteText} · ${rangeText}`];
    if (tab === "detections") {
      downloadCsv(
        csvName("anpr-detections"),
        toCsv(
          [
            { header: "Time", value: (d: DetectionView) => fmtDateTime(d.time) },
            { header: "Camera", value: (d) => d.cameraId },
            { header: "Site", value: (d) => getSite(d.siteId).name },
            { header: "Read", value: (d) => (d.plateRead ? formatPlate(d.plateRead) : "") },
            { header: "Corrected to", value: (d) => (d.correctedPlate ? formatPlate(d.correctedPlate) : "") },
            { header: "Confidence (%)", value: (d) => Math.round(d.confidence * 100) },
            { header: "Class", value: (d) => CLASS_LABEL[d.cls] },
            { header: "Status", value: (d) => d.status },
            { header: "Ticket", value: (d) => d.linkedWeighmentId ?? "" },
          ],
          shownDetections,
          meta,
        ),
      );
    } else {
      downloadCsv(
        csvName("weighments"),
        toCsv(
          [
            { header: "Ticket", value: (w: WeighmentView) => w.id },
            { header: "Site", value: (w) => getSite(w.siteId).name },
            { header: "Vehicle", value: (w) => formatPlate(w.plate) },
            { header: "Class", value: (w) => CLASS_LABEL[w.cls] },
            { header: "Vendor", value: (w) => vendorName(w.vendorId) ?? "" },
            { header: "Direction", value: (w) => w.direction },
            { header: "Material", value: (w) => w.material },
            { header: "First weight time", value: (w) => fmtDateTime(w.first.time) },
            { header: "First weight (kg)", value: (w) => w.first.kg },
            { header: "First is", value: (w) => weightRole(w, "first") },
            { header: "Second weight time", value: (w) => (w.second ? fmtDateTime(w.second.time) : "") },
            { header: "Second weight (kg)", value: (w) => w.second?.kg },
            { header: "Tare (kg)", value: (w) => w.tareKg },
            { header: "Gross (kg)", value: (w) => w.grossKg },
            { header: "Net (kg)", value: (w) => w.netKg },
            { header: "Status", value: (w) => w.status },
            { header: "ANPR reads linked", value: (w) => w.linkedDetectionIds.length },
            { header: "Exceptions", value: (w) => w.exceptions.map((e) => EXCEPTION_LABEL[e]).join("; ") },
          ],
          tab === "exceptions" ? withExceptions : shownWeighments,
          meta,
        ),
      );
    }
  };

  const liveSite: WeighbridgeSite = (WEIGHBRIDGE_SITES as readonly string[]).includes(site) ? (site as WeighbridgeSite) : "unit-2";

  return (
    <>
      <PageHeader
        page="weighbridge"
        actions={
          tab !== "live" && (
            <Button variant="outline" size="sm" onClick={exportCsv}>
              <Download className="size-4" aria-hidden /> Export CSV
            </Button>
          )
        }
      />
      <div className="space-y-4 p-6">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
          <StatCard label="Weighbridge transactions" value={weighments.length} sub={`${completed.length} completed · ${weighments.length - completed.length} in progress`} hint="Weighments started in the period (first weight taken), at the selected site." onClick={() => (setTab("weighments"), setStatus("all"))} />
          <StatCard label="Material out (net)" value={`${fmtNum(netOut / 1000, 1)} t`} hint="Net weight of completed outward weighments (gross − tare)." />
          <StatCard label="Material in (net)" value={`${fmtNum(netIn / 1000, 1)} t`} hint="Net weight of completed inward weighments (gross − tare)." />
          <StatCard label="ANPR reads" value={detections.length} sub={`${pct(recognised, detections.length)}% read cleanly`} hint="Number-plate camera reads in the period. Clean = recognised with no suggested correction." onClick={() => setTab("detections")} />
          <StatCard label="Exceptions" value={withExceptions.length + toFix.length} tone={withExceptions.length + toFix.length ? "warning" : "neutral"} sub={`${toFix.length} plates to check`} hint="Weighments with an exception, plus ANPR reads that failed or need a plate correction." onClick={() => setTab("exceptions")} />
          <StatCard label="Unregistered vehicles" value={unregistered.length} tone={unregistered.length ? "danger" : "neutral"} hint="Distinct plates weighed that aren't in the fleet register. Tag them on the Exceptions tab." onClick={() => setTab("exceptions")} />
        </div>

        <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)}>
          <TabsList>
            <TabsTrigger value="live">Live feed (simulated)</TabsTrigger>
            <TabsTrigger value="weighments">Weighments ({weighments.length})</TabsTrigger>
            <TabsTrigger value="detections">ANPR detections ({detections.length})</TabsTrigger>
            <TabsTrigger value="exceptions">Exceptions ({withExceptions.length + toFix.length})</TabsTrigger>
          </TabsList>

          <TabsContent value="live" className="mt-4">
            <LiveFeedTab wb={wb} initialSite={liveSite} onOpenTicket={(id) => setParam("ticket", id)} />
          </TabsContent>

          <TabsContent value="weighments" className="mt-4 space-y-3">
            <FilterBar>
              <FilterSelect
                label="Class"
                value={cls}
                onChange={setCls}
                options={[{ value: "all", label: "All" }, ...(["ardee", "vendor", "visitor", "unregistered"] as const).map((c) => ({ value: c, label: CLASS_LABEL[c] }))]}
              />
              <FilterSelect label="Direction" value={direction} onChange={setDirection} options={[{ value: "all", label: "All" }, { value: "outward", label: "Outward" }, { value: "inward", label: "Inward" }]} />
              <FilterSelect
                label="Status"
                value={status}
                onChange={setStatus}
                options={[
                  { value: "all", label: "All" },
                  { value: "completed", label: "Completed" },
                  { value: "in_progress", label: "In progress" },
                  { value: "exceptions", label: "With exceptions" },
                ]}
              />
              <SearchInput value={q} onChange={setQ} placeholder="Search plate or ticket" />
              <span className="text-muted-foreground ml-auto text-xs">{shownWeighments.length.toLocaleString("en-IN")} weighments</span>
            </FilterBar>
            <SimpleTable columns={weighmentColumns} rows={shownWeighments} rowKey={(w) => w.id} onRowClick={(w) => setParam("ticket", w.id)} selectedKey={ticketParam ?? undefined} />
          </TabsContent>

          <TabsContent value="detections" className="mt-4 space-y-3">
            <FilterBar>
              <FilterSelect
                label="Recognition"
                value={detStatus}
                onChange={setDetStatus}
                options={[
                  { value: "all", label: "All" },
                  { value: "recognised", label: "Recognised" },
                  { value: "corrected", label: "Corrected" },
                  { value: "failed", label: "Failed" },
                ]}
              />
              <FilterSelect
                label="Class"
                value={cls}
                onChange={setCls}
                options={[{ value: "all", label: "All" }, ...(["ardee", "vendor", "visitor", "unregistered"] as const).map((c) => ({ value: c, label: CLASS_LABEL[c] }))]}
              />
              <SearchInput value={q} onChange={setQ} placeholder="Search plate" />
            </FilterBar>
            <SimpleTable
              columns={detectionColumns}
              rows={shownDetections}
              rowKey={(d) => d.id}
              onRowClick={(d) => (d.linkedWeighmentId && d.status !== "failed" && !d.suggestion ? setParam("ticket", d.linkedWeighmentId) : setParam("detection", d.id))}
              dense
            />
          </TabsContent>

          <TabsContent value="exceptions" className="mt-4 space-y-6">
            <section className="space-y-2">
              <h3 className="text-sm font-bold">Plates to check ({toFix.length})</h3>
              <SimpleTable
                dense
                pageSize={20}
                rows={toFix}
                rowKey={(d) => d.id}
                onRowClick={(d) => setParam("detection", d.id)}
                empty="Every plate in this range was read cleanly or has been corrected."
                columns={[
                  { key: "t", header: "Time", cell: (d) => fmtWhen(d.time, nowMs) },
                  { key: "site", header: "Site", cell: (d) => getSite(d.siteId).name },
                  { key: "img", header: "Plate image", cell: (d) => <PlateImage plate={d.plate || "TS00XX0000"} width={120} blur={!d.plate} /> },
                  { key: "what", header: "Problem", cell: (d) => (d.suggestion ? <span>Read {formatPlate(d.plate)}, probably <PlateText plate={d.suggestion} /></span> : <span>Plate not read ({Math.round(d.confidence * 100)}%)</span>) },
                  { key: "act", header: "", cell: (d) => <Button size="sm" variant="outline" onClick={(e) => (e.stopPropagation(), setParam("detection", d.id))}>{d.suggestion ? "Confirm" : "Type plate"}</Button> },
                ]}
              />
            </section>
            <section className="space-y-2">
              <h3 className="text-sm font-bold">Unregistered vehicles ({unregistered.length})</h3>
              <SimpleTable
                dense
                pageSize={20}
                rows={unregistered}
                rowKey={(u) => u.plate}
                empty="No unregistered vehicles in this range."
                columns={[
                  { key: "p", header: "Plate", cell: (u) => <PlateText plate={u.plate} /> },
                  { key: "site", header: "Site", cell: (u) => getSite(u.siteId).name },
                  { key: "v", header: "Visits", numeric: true, cell: (u) => u.visits },
                  { key: "l", header: "Last seen", cell: (u) => fmtWhen(u.last, nowMs) },
                  { key: "act", header: "", cell: (u) => <Button size="sm" variant="outline" onClick={() => setTagging(u)}>Tag to vendor / visitor</Button> },
                ]}
              />
            </section>
            <section className="space-y-2">
              <h3 className="text-sm font-bold">Weighment exceptions ({withExceptions.filter((w) => w.exceptions.some((e) => e !== "unregistered")).length})</h3>
              <SimpleTable
                dense
                pageSize={20}
                rows={withExceptions.filter((w) => w.exceptions.some((e) => e !== "unregistered"))}
                rowKey={(w) => w.id}
                onRowClick={(w) => setParam("ticket", w.id)}
                empty="No overloads, tare mismatches, open tickets or unmatched weighments in this range."
                columns={[
                  { key: "id", header: "Ticket", cell: (w) => <span className="font-mono text-xs">{w.id}</span> },
                  { key: "t", header: "In", cell: (w) => fmtWhen(w.first.time, nowMs) },
                  { key: "p", header: "Vehicle", cell: (w) => <PlateText plate={w.plate} /> },
                  { key: "site", header: "Site", cell: (w) => getSite(w.siteId).name },
                  { key: "ex", header: "Exceptions", cell: (w) => <ExceptionPills exceptions={w.exceptions.filter((e) => e !== "unregistered")} /> },
                ]}
              />
            </section>
          </TabsContent>
        </Tabs>
      </div>
      <RecordSheet wb={wb} ticketId={ticketParam} detectionId={detectionParam} onClose={() => setParam("ticket", null)} onOpenTicket={(id) => setParam("ticket", id)} />
      <TagDialog plate={tagging?.plate ?? null} siteId={tagging?.siteId ?? "unit-2"} tareKg={tagging?.tare} onClose={() => setTagging(null)} />
    </>
  );
}
