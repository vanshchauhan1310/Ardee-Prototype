import { useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { Download, Info, Plus } from "lucide-react";
import { Pill } from "@/components/common/badges";
import { useCanDelete } from "@/components/common/confirm-delete";
import { FilterBar, FilterSelect, SearchInput } from "@/components/common/filters";
import { PlateText } from "@/components/common/plate";
import { SimpleTable, type Column } from "@/components/common/simple-table";
import { StatCard } from "@/components/common/stat-card";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { getSite } from "@/config/sites";
import { formatPlate, normalizePlate } from "@/data/plates";
import type { LiveStatus, Ownership, Vehicle, VehicleCategory } from "@/data/types";
import { csvName, downloadCsv, toCsv, type CsvColumn } from "@/lib/csv";
import { STATUS_LABEL, STATUS_TONE } from "@/map/status";
import { useFilters } from "@/store/filters";
import { inSite, useDevices, usePeople, useVehicles, useVendors } from "@/store/selectors";
import { DeleteVehicleDialog } from "./delete-vehicle-dialog";
import { VehicleFormDialog } from "./vehicle-form-dialog";
import { CATEGORIES, FITMENT_LABEL, FUEL_LABEL, FUEL_TONE, GPS_LABEL, GPS_TONE, buildRows, ownershipText, type Segment, type VehicleRow } from "./vehicle-meta";

const SEGMENT_ORDER: Record<Exclude<Segment, "all">, number> = { fitted: 0, not_fitted: 1, vendor: 2 };
const STATUS_ORDER: Record<LiveStatus, number> = { moving: 0, stopped: 1, idle: 2, offline: 3, no_gps: 4 };

const detailPath = (id: string) => `/vehicles/${id}`;

/** Doc 5.2: the fleet inventory, fitted and non-fitted kept apart. */
export function VehicleList() {
  const { site, siteText, rangeText } = useFilters();
  const vehicles = useVehicles();
  const devices = useDevices();
  const vendors = useVendors();
  const people = usePeople();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const segment = (params.get("tab") as Segment | null) ?? "all";
  const setSegment = (s: Segment) =>
    setParams(
      (p) => {
        if (s === "all") p.delete("tab");
        else p.set("tab", s);
        return p;
      },
      { replace: true },
    );

  const [q, setQ] = useState("");
  const [category, setCategory] = useState<"all" | VehicleCategory>("all");
  const [ownership, setOwnership] = useState<"all" | Ownership>("all");
  const [status, setStatus] = useState<"all" | "online" | LiveStatus>("all");
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Vehicle | undefined>();
  const [deleting, setDeleting] = useState<Vehicle | undefined>();
  const canDelete = useCanDelete();

  const rows = useMemo(
    () =>
      buildRows(
        vehicles.filter((v) => inSite(v.homeSiteId, site)),
        devices,
        vendors,
        people,
      ).sort((a, b) => SEGMENT_ORDER[a.segment] - SEGMENT_ORDER[b.segment] || STATUS_ORDER[a.v.status] - STATUS_ORDER[b.v.status] || a.v.id.localeCompare(b.v.id)),
    [vehicles, devices, vendors, people, site],
  );

  // KPI tiles: the whole fleet in the site filter (Overview's definitions).
  const fitted = rows.filter((r) => r.v.fitment === "fitted");
  const notFitted = rows.filter((r) => r.segment === "not_fitted");
  const vendor = rows.filter((r) => r.segment === "vendor");
  const online = fitted.filter((r) => r.v.status !== "offline");
  const offline = fitted.filter((r) => r.v.status === "offline");
  const moving = fitted.filter((r) => r.v.status === "moving");

  const needle = q.trim().toLowerCase();
  const plateNeedle = normalizePlate(q.trim());
  const shown = rows.filter(
    (r) =>
      (segment === "all" || r.segment === segment) &&
      (category === "all" || r.v.category === category) &&
      (ownership === "all" || r.v.ownership === ownership) &&
      (status === "all" || (status === "online" ? r.v.fitment === "fitted" && r.v.status !== "offline" : r.v.status === status)) &&
      (!needle ||
        (plateNeedle && r.v.id.includes(plateNeedle)) ||
        r.v.model.toLowerCase().includes(needle) ||
        r.driver?.name.toLowerCase().includes(needle) ||
        r.vendor?.name.toLowerCase().includes(needle)),
  );

  const tileFilter = (s: Segment, st: typeof status = "all") => {
    setSegment(s);
    setStatus(st);
  };

  const columns: Column<VehicleRow>[] = [
    {
      key: "plate",
      header: "Registration",
      cell: (r) => (
        <div>
          <PlateText plate={r.v.id} />
          <div className="text-muted-foreground mt-0.5 text-xs">{r.v.model}</div>
        </div>
      ),
    },
    { key: "cat", header: "Category", cell: (r) => r.v.category },
    { key: "own", header: "Ownership", cell: (r) => <span className="text-xs">{ownershipText(r)}</span> },
    { key: "site", header: "Site / hub", cell: (r) => getSite(r.v.homeSiteId).name },
    {
      key: "fit",
      header: "Device fitment",
      cell: (r) => (
        <Pill tone={r.v.fitment === "fitted" ? "info" : "neutral"} dot={false}>
          {FITMENT_LABEL[r.v.fitment]}
        </Pill>
      ),
    },
    { key: "gps", header: "GPS tracker", cell: (r) => <Pill tone={GPS_TONE[r.gps]}>{GPS_LABEL[r.gps]}</Pill> },
    { key: "fuel", header: "Fuel sensor", cell: (r) => <Pill tone={FUEL_TONE[r.fuel]}>{FUEL_LABEL[r.fuel]}</Pill> },
    { key: "st", header: "Current status", cell: (r) => <Pill tone={STATUS_TONE[r.v.status]}>{STATUS_LABEL[r.v.status]}</Pill> },
    {
      key: "drv",
      header: "Assigned driver",
      cell: (r) => (r.driver ? <span className="text-xs">{r.driver.name}</span> : <span className="text-muted-foreground text-xs">–</span>),
    },
    {
      key: "act",
      header: <span className="sr-only">Actions</span>,
      cell: (r) => (
        <div className="flex justify-end gap-1">
          <Button variant="ghost" size="sm" onClick={(e) => (e.stopPropagation(), setEditing(r.v))}>
            Edit
          </Button>
          <Button variant="ghost" size="sm" onClick={(e) => (e.stopPropagation(), navigate(detailPath(r.v.id)))}>
            View
          </Button>
          {canDelete && (
            <Button variant="ghost" size="sm" className="text-status-danger" aria-label={`Delete ${r.v.plate}`} onClick={(e) => (e.stopPropagation(), setDeleting(r.v))}>
              Delete
            </Button>
          )}
        </div>
      ),
    },
  ];

  const exportCsv = () => {
    const cols: CsvColumn<VehicleRow>[] = [
      { header: "Registration", value: (r) => formatPlate(r.v.id) },
      { header: "Category", value: (r) => r.v.category },
      { header: "Model", value: (r) => r.v.model },
      { header: "Ownership", value: (r) => (r.v.ownership === "ardee" ? "Ardee-owned" : "Vendor") },
      { header: "Vendor", value: (r) => r.vendor?.name ?? "" },
      { header: "Site / hub", value: (r) => getSite(r.v.homeSiteId).name },
      { header: "Device fitment", value: (r) => FITMENT_LABEL[r.v.fitment] },
      { header: "GPS tracker", value: (r) => GPS_LABEL[r.gps] },
      { header: "Fuel sensor", value: (r) => FUEL_LABEL[r.fuel].replace(" · ", ", ") },
      { header: "Current status", value: (r) => STATUS_LABEL[r.v.status] },
      { header: "Assigned driver", value: (r) => r.driver?.name ?? "" },
      { header: "Driver ID", value: (r) => r.driver?.id ?? "" },
    ];
    downloadCsv(csvName("vehicles"), toCsv(cols, shown, [`Vehicles · ${siteText} · ${rangeText}`]));
  };

  const counts: Record<Segment, number> = { all: rows.length, fitted: fitted.length, not_fitted: notFitted.length, vendor: vendor.length };

  return (
    <>
      <PageHeader
        page="vehicles"
        actions={
          <>
            <Button variant="outline" size="sm" onClick={exportCsv}>
              <Download className="size-4" aria-hidden /> Export CSV
            </Button>
            <Button size="sm" onClick={() => setAdding(true)}>
              <Plus className="size-4" aria-hidden /> Add vehicle
            </Button>
          </>
        }
      />
      <div className="space-y-4 p-6">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
          <StatCard label="Total fleet" value={rows.length} sub={`${fitted.length} fitted · ${rows.length - fitted.length} without GPS`} hint="All vehicles in the site filter: Ardee's own and vendors'." active={segment === "all" && status === "all"} onClick={() => tileFilter("all")} />
          <StatCard label="GPS-fitted" value={fitted.length} tone="info" hint="Ardee vehicles with a GPS tracker installed. Only these have a live position." active={segment === "fitted" && status === "all"} onClick={() => tileFilter("fitted")} />
          <StatCard label="Ardee, not fitted" value={notFitted.length} hint="Ardee-owned vehicles with no GPS device, so no live position." active={segment === "not_fitted"} onClick={() => tileFilter("not_fitted")} />
          <StatCard label="Vendor" value={vendor.length} hint="Third-party vehicles. GPS doesn't apply; they are only seen at the weighbridge gate." active={segment === "vendor"} onClick={() => tileFilter("vendor")} />
          <StatCard label="Online" value={online.length} tone="success" sub={`of ${fitted.length} fitted`} hint="GPS-fitted vehicles reporting right now: moving, stopped or idle." active={status === "online"} onClick={() => tileFilter("fitted", "online")} />
          <StatCard label="Offline" value={offline.length} tone={offline.length ? "danger" : "neutral"} sub={`of ${fitted.length} fitted`} hint="GPS-fitted vehicles not reporting right now." active={status === "offline"} onClick={() => tileFilter("fitted", "offline")} />
          <StatCard label="Moving" value={moving.length} tone="success" sub={`${online.length - moving.length} stopped / idle`} hint="GPS-fitted vehicles driving right now. Stopped / idle = online but not moving." active={status === "moving"} onClick={() => tileFilter("fitted", "moving")} />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Tabs value={segment} onValueChange={(v) => setSegment(v as Segment)}>
            <TabsList>
              <TabsTrigger value="all">All ({counts.all})</TabsTrigger>
              <TabsTrigger value="fitted">GPS-fitted ({counts.fitted})</TabsTrigger>
              <TabsTrigger value="not_fitted">Not fitted ({counts.not_fitted})</TabsTrigger>
              <TabsTrigger value="vendor">Vendor ({counts.vendor})</TabsTrigger>
            </TabsList>
          </Tabs>
          <FilterBar>
            <SearchInput value={q} onChange={setQ} placeholder="Search plate, model, driver, vendor" />
            <FilterSelect label="Category" value={category} onChange={setCategory} options={[{ value: "all", label: "All" }, ...CATEGORIES.map((c) => ({ value: c, label: c }))]} />
            <FilterSelect
              label="Ownership"
              value={ownership}
              onChange={setOwnership}
              options={[
                { value: "all", label: "All" },
                { value: "ardee", label: "Ardee-owned" },
                { value: "vendor", label: "Vendor" },
              ]}
            />
            <FilterSelect
              label="Status"
              value={status}
              onChange={setStatus}
              options={[
                { value: "all", label: "All" },
                { value: "online", label: "Online (any)" },
                { value: "moving", label: STATUS_LABEL.moving },
                { value: "stopped", label: STATUS_LABEL.stopped },
                { value: "idle", label: STATUS_LABEL.idle },
                { value: "offline", label: STATUS_LABEL.offline },
                { value: "no_gps", label: STATUS_LABEL.no_gps },
              ]}
            />
          </FilterBar>
        </div>

        <SimpleTable columns={columns} rows={shown} rowKey={(r) => r.v.id} onRowClick={(r) => navigate(detailPath(r.v.id))} empty="No vehicles match these filters." />

        <p className="text-muted-foreground flex items-start gap-2 text-xs">
          <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          Showing {shown.length} of {rows.length} vehicles in {siteText}. Vehicles without GPS (Ardee not fitted and vendor) have no live position; vendor vehicles are only seen at the weighbridge gate.
        </p>
      </div>
      <VehicleFormDialog open={adding} onOpenChange={setAdding} defaultSite={site === "all" ? undefined : site} onSaved={(id) => navigate(detailPath(id))} />
      <VehicleFormDialog open={Boolean(editing)} onOpenChange={(o) => !o && setEditing(undefined)} vehicle={editing} />
      <DeleteVehicleDialog vehicle={deleting} onClose={() => setDeleting(undefined)} />
    </>
  );
}
