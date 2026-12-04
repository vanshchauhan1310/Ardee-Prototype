import { Link, Route, Routes } from "react-router";
import { Building2, Download, MapPin, Scale } from "lucide-react";
import { Pill } from "@/components/common/badges";
import { StatCard } from "@/components/common/stat-card";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { csvName, downloadCsv, toCsv, type CsvColumn } from "@/lib/csv";
import { fmtAgo, fmtDateTime } from "@/lib/format";
import { useFilters } from "@/store/filters";
import { inSite, useGeneratedAt } from "@/store/selectors";
import { deviceLastSync } from "../attendance/attendance-meta";
import { HubDetail } from "./hub-detail";
import { useHubSummaries, type HubSummary } from "./hub-summary";

/** Doc 5.5. Mounted at /hubs/*: the list, and /hubs/:siteId for one hub. */
export function HubsPage() {
  return (
    <Routes>
      <Route index element={<HubList />} />
      <Route path=":siteId" element={<HubDetail />} />
    </Routes>
  );
}

function HubList() {
  const { site, now, siteText, rangeText } = useFilters();
  const nowMs = now.getTime();
  const generatedAt = useGeneratedAt();
  const all = useHubSummaries();
  const hubs = all.filter((h) => inSite(h.site.id, site));
  const active = hubs.filter((h) => h.active).length;
  const devicesOnline = hubs.filter((h) => h.attendanceDevice?.status === "online").length;
  const sum = (f: (h: HubSummary) => number) => hubs.reduce((n, h) => n + f(h), 0);

  const exportCsv = () => {
    const cols: CsvColumn<HubSummary>[] = [
      { header: "Hub", value: (h) => h.site.name },
      { header: "Location", value: (h) => h.site.location },
      { header: "Region", value: (h) => h.site.region },
      { header: "Status", value: (h) => (h.active ? "Active" : "Inactive") },
      { header: "Vehicles", value: (h) => h.vehicles.length },
      { header: "GPS fitted", value: (h) => h.fitted },
      { header: "Not fitted", value: (h) => h.notFitted },
      { header: "Vendor", value: (h) => h.vendor },
      { header: "People registered", value: (h) => h.people.length },
      { header: "Rostered today", value: (h) => h.rostered },
      { header: "Checked in", value: (h) => h.checkedIn },
      { header: "Checked out", value: (h) => h.checkedOut },
      { header: "Yet to check in", value: (h) => h.yetToCheckIn },
      { header: "Attendance device", value: (h) => h.attendanceDevice?.id },
      { header: "Device status", value: (h) => h.attendanceDevice?.status },
      { header: "Last sync", value: (h) => (h.attendanceDevice ? fmtDateTime(deviceLastSync(h.attendanceDevice, nowMs, generatedAt)) : "") },
      { header: "Weighbridge / ANPR", value: (h) => (h.site.weighbridge ? "Yes" : "No") },
    ];
    downloadCsv(csvName("hubs"), toCsv(cols, hubs, [`Hubs · ${siteText} · ${rangeText}`]));
  };

  return (
    <>
      <PageHeader
        page="hubs"
        actions={
          <Button variant="outline" size="sm" onClick={exportCsv}>
            <Download className="size-4" aria-hidden /> Export CSV
          </Button>
        }
      />
      <div className="space-y-4 p-6">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
          <StatCard label="Configured hubs" value={hubs.length} sub={site === "all" ? "all sites" : siteText} hint="Hubs set up in the site master, within the site filter." />
          <StatCard label="Active" value={active} tone="success" hint="Hubs in operation. An offline attendance device doesn't make a hub inactive." />
          <StatCard label="Inactive" value={hubs.length - active} hint="Configured hubs not in operation." />
          <StatCard label="Attendance devices online" value={`${devicesOnline} / ${hubs.length}`} tone={devicesOnline < hubs.length ? "warning" : "success"} hint="Hubs whose attendance device is reporting. Today's attendance comes from these devices." />
          <StatCard label="Vehicles assigned" value={sum((h) => h.vehicles.length)} sub={`${sum((h) => h.fitted)} fitted · ${sum((h) => h.notFitted)} not fitted · ${sum((h) => h.vendor)} vendor`} hint="Vehicles counted by home hub." />
          <StatCard label="People rostered today" value={sum((h) => h.rostered)} sub={`of ${sum((h) => h.people.length)} registered`} hint="People due at work today (not on leave or weekly off), from each hub's attendance device." />
        </div>

        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {hubs.map((h) => (
            <HubCard key={h.site.id} h={h} nowMs={nowMs} generatedAt={generatedAt} />
          ))}
        </div>
        <p className="text-muted-foreground text-xs">Today's attendance comes from each hub's attendance device; vehicle counts are by home hub.</p>
      </div>
    </>
  );
}

function HubCard({ h, nowMs, generatedAt }: { h: HubSummary; nowMs: number; generatedAt: number }) {
  const dev = h.attendanceDevice;
  const lastSync = dev ? deviceLastSync(dev, nowMs, generatedAt) : undefined;
  return (
    <Link to={`/hubs/${h.site.id}`} className="bg-card hover:border-ring/60 block rounded-lg border p-4 shadow-xs transition-colors">
      <div className="flex items-start gap-2">
        <Building2 className="text-muted-foreground mt-0.5 size-5 shrink-0" aria-hidden />
        <div className="min-w-0">
          <div className="font-bold">{h.site.name}</div>
          <div className="text-muted-foreground flex items-center gap-1 text-xs">
            <MapPin className="size-3" aria-hidden /> {h.site.location} · {h.site.region}
          </div>
        </div>
        <Pill tone={h.active ? "success" : "neutral"} className="ml-auto">
          {h.active ? "Active" : "Inactive"}
        </Pill>
      </div>

      <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
        <div>
          <dt className="text-muted-foreground text-xs">Assigned vehicles</dt>
          <dd className="font-semibold tabular-nums">{h.vehicles.length}</dd>
          <dd className="text-muted-foreground text-xs">
            {h.fitted} fitted · {h.notFitted} not fitted · {h.vendor} vendor
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground text-xs">People rostered today</dt>
          <dd className="font-semibold tabular-nums">
            {h.rostered} <span className="text-muted-foreground text-xs font-normal">of {h.people.length}</span>
          </dd>
          <dd className="text-muted-foreground text-xs">
            {h.checkedIn} in · {h.checkedOut} out · {h.yetToCheckIn} yet to check in
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground text-xs">Attendance device</dt>
          <dd className="flex items-center gap-1.5">
            <span className="font-mono text-xs">{dev?.id ?? "–"}</span>
            {dev && <Pill tone={dev.status === "online" ? "success" : "danger"}>{dev.status === "online" ? "Online" : "Offline"}</Pill>}
          </dd>
          {lastSync !== undefined && <dd className="text-muted-foreground text-xs">Last sync {fmtAgo(lastSync, nowMs)}</dd>}
          {h.pendingSync > 0 && <dd className="text-status-high text-xs font-medium">{h.pendingSync} records pending sync</dd>}
        </div>
        <div>
          <dt className="text-muted-foreground text-xs">Weighbridge / ANPR</dt>
          <dd>
            {h.site.weighbridge ? (
              <Pill tone="info" dot={false}>
                <Scale className="size-3" aria-hidden /> Weighbridge + ANPR
              </Pill>
            ) : (
              <span className="text-muted-foreground text-xs">None</span>
            )}
          </dd>
        </div>
      </dl>
    </Link>
  );
}
