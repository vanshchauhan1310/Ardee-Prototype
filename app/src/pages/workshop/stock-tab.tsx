import { useMemo, useState } from "react";
import { Link } from "react-router";
import { BookOpen, ClipboardCheck, Download, PackageMinus, PackagePlus } from "lucide-react";
import { Pill } from "@/components/common/badges";
import { FilterBar, FilterSelect, SearchInput } from "@/components/common/filters";
import { PlateText } from "@/components/common/plate";
import { SimpleTable, type Column } from "@/components/common/simple-table";
import { StatCard } from "@/components/common/stat-card";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { getSite, type SiteId } from "@/config/sites";
import type { PartMove, PartMoveKind, StockStatus } from "@/data/inventory";
import { formatPlate, normalizePlate } from "@/data/plates";
import { csvName, downloadCsv, toCsv, type CsvColumn } from "@/lib/csv";
import { fmtDateTime, fmtNum, fmtWhen } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useCanEditInventory } from "./access";
import { CatalogueSheet } from "./catalogue-editor";
import { KIND_META, STATUS_META, fmtRs, moveDelta, partInfo, useStockScope, type StockRow } from "./stock-data";
import { MoveDetails, PartDetailSheet } from "./stock-detail-sheet";
import { StockActionDialog, type StockAction } from "./stock-dialogs";

/** Third tab: spend per vehicle (Workshop Stores) or per department (Inventory). */
type Tab = "stock" | "movements" | "spend";

interface MoveRow {
  m: PartMove;
  name: string;
  partNo: string;
  deleted: boolean;
  categoryId: string;
  unit: string;
  value: number;
}

interface SpendRow {
  key: string;
  /** Vehicle id (Workshop Stores) or department (Inventory). */
  target: string;
  category?: string;
  siteId: SiteId;
  issues: number;
  cost: number;
  top: { name: string; cost: number }[];
}

/**
 * Stock at the hubs for the book in useStockBook(): stock, movements and spend
 * per vehicle (Workshop Stores) or per department (Inventory).
 */
export function StockTab() {
  const { kind: bookKind, labels: L, inv, vehicles, people, site, sites, rows, moves, asOf, siteText, rangeText } = useStockScope();
  const ops = bookKind === "operations";
  const canEdit = useCanEditInventory();
  const [tab, setTab] = useState<Tab>("stock");
  const [category, setCategory] = useState("all");
  const [status, setStatus] = useState<"all" | StockStatus>("all");
  const [hub, setHub] = useState<"all" | SiteId>("all");
  const [q, setQ] = useState("");
  const [kind, setKind] = useState<"all" | PartMoveKind>("all");
  const [moveCategory, setMoveCategory] = useState("all");
  const [vehicleQ, setVehicleQ] = useState("");
  const [open, setOpen] = useState<{ partId: string; siteId?: SiteId } | null>(null);
  const [action, setAction] = useState<StockAction | null>(null);
  const [catalogue, setCatalogue] = useState(false);

  const catName = (id: string) => inv.categories.find((c) => c.id === id)?.name ?? "–";
  const vehicleById = useMemo(() => new Map(vehicles.map((v) => [v.id, v])), [vehicles]);
  const personName = useMemo(() => new Map(people.map((p) => [p.id, p.name])), [people]);

  // KPIs
  const stockValue = rows.reduce((s, r) => s + r.value, 0);
  const low = rows.filter((r) => r.status === "low").length;
  const out = rows.filter((r) => r.status === "out").length;
  const moveRows: MoveRow[] = useMemo(
    () =>
      moves.map((m) => {
        const info = partInfo(inv, m.partId);
        return { m, name: info.name, partNo: info.partNo, deleted: info.deleted, categoryId: info.part?.categoryId ?? "", unit: info.part?.unit ?? "", value: m.qty * (info.part?.unitCost ?? 0) };
      }),
    [moves, inv],
  );
  const issues = useMemo(() => moveRows.filter((r) => r.m.kind === "issue"), [moveRows]);
  const receipts = useMemo(() => moveRows.filter((r) => r.m.kind === "receipt"), [moveRows]);
  const issueSpend = issues.reduce((s, r) => s + r.value, 0);
  const receiptValue = receipts.reduce((s, r) => s + r.value, 0);

  // Stock table
  const needle = q.trim().toLowerCase();
  const stockRows = rows
    .filter(
      (r) =>
        (category === "all" || r.part.categoryId === category) &&
        (status === "all" || r.status === status) &&
        (hub === "all" || r.siteId === hub) &&
        (!needle || r.part.name.toLowerCase().includes(needle) || r.part.partNo.toLowerCase().includes(needle)),
    )
    .sort((a, b) => rank(a.status) - rank(b.status) || a.part.name.localeCompare(b.part.name) || a.siteId.localeCompare(b.siteId));

  // Movements
  const vNeedle = normalizePlate(vehicleQ);
  const tNeedle = vehicleQ.trim().toLowerCase();
  const matchesTarget = (m: PartMove) =>
    ops
      ? !tNeedle || (m.department ?? "").toLowerCase().includes(tNeedle) || (m.personId ? (personName.get(m.personId) ?? "").toLowerCase().includes(tNeedle) : false)
      : !vNeedle || (m.vehicleId ?? "").includes(vNeedle);
  const shownMoves = moveRows.filter((r) => (kind === "all" || r.m.kind === kind) && (moveCategory === "all" || r.categoryId === moveCategory) && matchesTarget(r.m));

  // Spend per vehicle / department
  const spend: SpendRow[] = useMemo(() => {
    const by = new Map<string, SpendRow & { parts: Map<string, number> }>();
    for (const r of issues) {
      const target = ops ? r.m.department : r.m.vehicleId;
      if (!target) continue;
      // A vehicle belongs to one hub; a department is counted per hub.
      const key = ops ? `${target}|${r.m.siteId}` : target;
      const row = by.get(key) ?? { key, target, category: ops ? undefined : vehicleById.get(target)?.category, siteId: r.m.siteId, issues: 0, cost: 0, top: [], parts: new Map() };
      row.issues += 1;
      row.cost += r.value;
      row.parts.set(r.name, (row.parts.get(r.name) ?? 0) + r.value);
      by.set(key, row);
    }
    return [...by.values()]
      .map(({ parts, ...row }) => ({
        ...row,
        top: [...parts.entries()]
          .sort((a, b) => b[1] - a[1])
          .slice(0, 3)
          .map(([name, cost]) => ({ name, cost })),
      }))
      .sort((a, b) => b.cost - a.cost);
  }, [issues, vehicleById, ops]);

  const filterBy = (t: Tab, st: "all" | StockStatus, k: "all" | PartMoveKind) => {
    setTab(t);
    setStatus(st);
    setKind(k);
  };

  const categoryOptions = [{ value: "all", label: "All" }, ...inv.categories.map((c) => ({ value: c.id, label: c.name }))];

  const stockColumns: Column<StockRow>[] = [
    {
      key: "part",
      header: L.Item,
      cell: (r) => (
        <div>
          <div className="font-medium">{r.part.name}</div>
          <div className="text-muted-foreground font-mono text-xs">{r.part.partNo}</div>
        </div>
      ),
    },
    { key: "cat", header: "Category", cell: (r) => catName(r.part.categoryId) },
    ...(site === "all" ? [{ key: "hub", header: "Hub", cell: (r: StockRow) => getSite(r.siteId).name }] : []),
    { key: "bar", header: "On hand vs minimum", cell: (r) => <StockBar qty={r.qty} min={r.part.minStock} status={r.status} unit={r.part.unit} /> },
    { key: "unit", header: "Unit", cell: (r) => r.part.unit },
    { key: "val", header: "Value", numeric: true, cell: (r) => fmtRs(r.value) },
    { key: "st", header: "Status", cell: (r) => <Pill tone={STATUS_META[r.status].tone}>{STATUS_META[r.status].label}</Pill> },
  ];

  const moveColumns: Column<MoveRow>[] = [
    { key: "t", header: "Time", cell: (r) => <span className="whitespace-nowrap tabular-nums">{fmtWhen(r.m.time, asOf)}</span> },
    { key: "k", header: "Type", cell: (r) => <Pill tone={KIND_META[r.m.kind].tone}>{KIND_META[r.m.kind].label}</Pill> },
    {
      key: "part",
      header: L.Item,
      cell: (r) => (
        <div>
          <div className="font-medium">
            {r.name}
            {r.deleted && <span className="text-muted-foreground ml-1 text-xs font-normal">(deleted {L.itemNoun})</span>}
          </div>
          <div className="text-muted-foreground font-mono text-xs">{r.partNo}</div>
        </div>
      ),
    },
    { key: "cat", header: "Category", cell: (r) => (r.categoryId ? catName(r.categoryId) : "–") },
    ...(site === "all" ? [{ key: "hub", header: "Hub", cell: (r: MoveRow) => getSite(r.m.siteId).name }] : []),
    {
      key: "q",
      header: "Qty",
      numeric: true,
      cell: (r) => {
        const d = moveDelta(r.m);
        return <span className={cn("whitespace-nowrap", d < 0 ? "text-status-danger" : "text-status-success")}>{`${d > 0 ? "+" : "−"}${fmtNum(Math.abs(d), Number.isInteger(d) ? 0 : 1)} ${r.unit}`}</span>;
      },
    },
    { key: "v", header: "Value", numeric: true, cell: (r) => fmtRs(r.value) },
    { key: "d", header: ops ? "Department / PO · note" : "Vehicle / PO · note", cell: (r) => <MoveDetails m={r.m} /> },
  ];

  const spendColumns: Column<SpendRow>[] = [
    ops
      ? { key: "v", header: "Department", cell: (r: SpendRow) => <span className="font-medium">{r.target}</span> }
      : {
          key: "v",
          header: "Vehicle",
          cell: (r: SpendRow) => (
            <Link to={`/vehicles/${r.target}`} onClick={(e) => e.stopPropagation()} className="hover:opacity-80">
              <PlateText plate={r.target} />
            </Link>
          ),
        },
    ...(ops ? [] : [{ key: "type", header: "Type", cell: (r: SpendRow) => r.category ?? "–" }]),
    ...(site === "all" ? [{ key: "hub", header: "Hub", cell: (r: SpendRow) => getSite(r.siteId).name }] : []),
    { key: "n", header: "Issues", numeric: true, cell: (r) => r.issues },
    { key: "c", header: `${L.Items} cost`, numeric: true, cell: (r) => <span className="font-semibold">{fmtRs(r.cost)}</span> },
    { key: "top", header: `Top ${L.itemPlural}`, className: "whitespace-normal text-xs", cell: (r) => r.top.map((p) => `${p.name} (${fmtRs(p.cost)})`).join(" · ") },
  ];

  const exportCsv = () => {
    const meta = [`${L.bookTitle} · ${siteText} · ${rangeText}`];
    if (tab === "movements") {
      const cols: CsvColumn<MoveRow>[] = [
        { header: "Time", value: (r) => fmtDateTime(r.m.time) },
        { header: "Type", value: (r) => KIND_META[r.m.kind].label },
        { header: L.Item, value: (r) => (r.deleted ? `${r.name} (deleted ${L.itemNoun})` : r.name) },
        { header: `${L.Item} no`, value: (r) => r.partNo },
        { header: "Category", value: (r) => (r.categoryId ? catName(r.categoryId) : "") },
        { header: "Hub", value: (r) => getSite(r.m.siteId).name },
        { header: "Qty", value: (r) => moveDelta(r.m) },
        { header: "Unit", value: (r) => r.unit },
        { header: "Value (₹)", value: (r) => Math.round(r.value) },
        ...(ops
          ? [
              { header: "Department", value: (r: MoveRow) => r.m.department },
              { header: "Person", value: (r: MoveRow) => (r.m.personId ? (personName.get(r.m.personId) ?? r.m.personId) : "") },
            ]
          : [
              { header: "Vehicle", value: (r: MoveRow) => (r.m.vehicleId ? formatPlate(r.m.vehicleId) : "") },
              { header: "Job card", value: (r: MoveRow) => r.m.jobCard },
              { header: "Mechanic", value: (r: MoveRow) => r.m.mechanic },
            ]),
        { header: "PO no", value: (r) => r.m.poNo },
        { header: "Vendor", value: (r) => r.m.vendor },
        { header: "Note", value: (r) => r.m.note },
      ];
      downloadCsv(csvName(`${L.csvPrefix}-movements`), toCsv(cols, shownMoves, meta));
    } else if (tab === "spend") {
      const cols: CsvColumn<SpendRow>[] = [
        ...(ops
          ? [{ header: "Department", value: (r: SpendRow) => r.target }]
          : [
              { header: "Vehicle", value: (r: SpendRow) => formatPlate(r.target) },
              { header: "Type", value: (r: SpendRow) => r.category },
            ]),
        { header: "Hub", value: (r) => getSite(r.siteId).name },
        { header: "Issues", value: (r) => r.issues },
        { header: `${L.Items} cost (₹)`, value: (r) => Math.round(r.cost) },
        { header: `Top ${L.itemPlural}`, value: (r) => r.top.map((p) => p.name).join("; ") },
      ];
      downloadCsv(csvName(`${L.csvPrefix}-by-${L.issueTarget}`), toCsv(cols, spend, meta));
    } else {
      const cols: CsvColumn<StockRow>[] = [
        { header: L.Item, value: (r) => r.part.name },
        { header: `${L.Item} no`, value: (r) => r.part.partNo },
        { header: "Category", value: (r) => catName(r.part.categoryId) },
        { header: "Hub", value: (r) => getSite(r.siteId).name },
        { header: "On hand", value: (r) => r.qty },
        { header: "Minimum", value: (r) => r.part.minStock },
        { header: "Unit", value: (r) => r.part.unit },
        { header: "Unit cost (₹)", value: (r) => r.part.unitCost },
        { header: "Value (₹)", value: (r) => Math.round(r.value) },
        { header: "Status", value: (r) => STATUS_META[r.status].label },
      ];
      downloadCsv(csvName(`${L.csvPrefix}-stock`), toCsv(cols, stockRows, meta));
    }
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        <StatCard label="Stock value now" value={fmtRs(stockValue)} sub={`${rows.filter((r) => r.qty > 0).length} lines in stock`} hint={`Value of ${L.itemNoun} stock on hand at the hubs, at unit cost. A line is one ${L.itemNoun} at one hub.`} active={tab === "stock" && status === "all"} onClick={() => filterBy("stock", "all", kind)} />
        <StatCard label="Below minimum" value={low} hint={`${L.itemNoun} × hub lines with some stock, but less than the ${L.itemNoun}'s minimum.`} tone={low ? "warning" : "neutral"} active={tab === "stock" && status === "low"} onClick={() => filterBy("stock", "low", kind)} />
        <StatCard label="Out of stock" value={out} hint={`${L.itemNoun} × hub lines with nothing on hand.`} tone={out ? "danger" : "neutral"} active={tab === "stock" && status === "out"} onClick={() => filterBy("stock", "out", kind)} />
        <StatCard label="Issues" value={fmtNum(issues.length)} sub={`${fmtRs(issueSpend)} ${L.issuedWord}`} hint="Stock issued out of the hubs in the range, valued at unit cost." tone="info" active={tab === "movements" && kind === "issue"} onClick={() => filterBy("movements", status, "issue")} />
        <StatCard label="Receipts" value={fmtNum(receipts.length)} sub={`${fmtRs(receiptValue)} received`} hint="Stock received into the hubs in the range, valued at unit cost." tone="success" active={tab === "movements" && kind === "receipt"} onClick={() => filterBy("movements", status, "receipt")} />
      </div>

      <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)}>
        <div className="flex flex-wrap items-center gap-2">
          <TabsList>
            <TabsTrigger value="stock">Stock</TabsTrigger>
            <TabsTrigger value="movements">Movements ({fmtNum(moveRows.length)})</TabsTrigger>
            <TabsTrigger value="spend">{ops ? "By department" : "By vehicle"}</TabsTrigger>
          </TabsList>
          <FilterBar>
            {tab === "stock" && (
              <>
                <FilterSelect label="Category" value={category} onChange={setCategory} options={categoryOptions} />
                <FilterSelect
                  label="Status"
                  value={status}
                  onChange={setStatus}
                  options={[
                    { value: "all", label: "All" },
                    { value: "ok", label: "OK" },
                    { value: "low", label: "Low" },
                    { value: "out", label: "Out" },
                  ]}
                />
                {site === "all" && <FilterSelect label="Hub" value={hub} onChange={setHub} options={[{ value: "all", label: "All" }, ...sites.map((s) => ({ value: s.id, label: s.name }))]} />}
                <SearchInput value={q} onChange={setQ} placeholder={`Search ${L.itemNoun} name or no`} />
              </>
            )}
            {tab === "movements" && (
              <>
                <FilterSelect
                  label="Type"
                  value={kind}
                  onChange={setKind}
                  options={[
                    { value: "all", label: "All" },
                    { value: "receipt", label: "Receipt" },
                    { value: "issue", label: "Issue" },
                    { value: "adjust", label: "Adjust" },
                  ]}
                />
                <FilterSelect label="Category" value={moveCategory} onChange={setMoveCategory} options={categoryOptions} />
                <SearchInput value={vehicleQ} onChange={setVehicleQ} placeholder={ops ? "Search department or person" : "Search vehicle number"} />
              </>
            )}
          </FilterBar>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            {canEdit && (
              <>
                <Button size="sm" variant="outline" onClick={() => setAction("receive")}>
                  <PackagePlus className="size-4" aria-hidden /> Receive stock
                </Button>
                <Button size="sm" variant="outline" onClick={() => setAction("issue")}>
                  <PackageMinus className="size-4" aria-hidden /> Issue to {L.issueTarget}
                </Button>
                <Button size="sm" variant="outline" onClick={() => setAction("adjust")}>
                  <ClipboardCheck className="size-4" aria-hidden /> Adjust count
                </Button>
              </>
            )}
            <Button size="sm" variant="outline" onClick={() => setCatalogue(true)}>
              <BookOpen className="size-4" aria-hidden /> {canEdit ? "Manage catalogue" : "Catalogue"}
            </Button>
            <Button size="sm" variant="outline" onClick={exportCsv}>
              <Download className="size-4" aria-hidden /> Export CSV
            </Button>
          </div>
        </div>

        <TabsContent value="stock" className="mt-3 space-y-2">
          <SimpleTable columns={stockColumns} rows={stockRows} rowKey={(r) => r.key} onRowClick={(r) => setOpen({ partId: r.part.id, siteId: r.siteId })} empty="No stock lines for these filters." />
          <p className="text-muted-foreground text-xs">
            Stock now at each hub: opening stock + receipts − issues ± count adjustments.{" "}
            {ops ? "Lines show where an item has stock or has moved there." : "Lines show where a part has stock, fits a vehicle based at the hub, or has moved there."} Low = below the{" "}
            {L.itemNoun}&apos;s minimum.
          </p>
        </TabsContent>
        <TabsContent value="movements" className="mt-3">
          <SimpleTable
            columns={moveColumns}
            rows={shownMoves}
            rowKey={(r) => r.m.id}
            onRowClick={(r) => setOpen({ partId: r.m.partId, siteId: r.m.siteId })}
            empty={`No ${L.itemNoun} movements for these filters.`}
          />
        </TabsContent>
        <TabsContent value="spend" className="mt-3 space-y-2">
          <SimpleTable columns={spendColumns} rows={spend} rowKey={(r) => r.key} empty={ops ? "No items issued to departments in this range." : "No spares issued to vehicles in this range."} />
          <p className="text-muted-foreground text-xs">
            {ops ? "Items issued to each department at each hub in the range" : "Spares issued to each vehicle in the range"}, valued at the catalogue&apos;s unit cost.
          </p>
        </TabsContent>
      </Tabs>

      <PartDetailSheet partId={open?.partId ?? null} siteId={open?.siteId} onClose={() => setOpen(null)} />
      {canEdit && <StockActionDialog action={action} onClose={() => setAction(null)} defaultSite={hub === "all" ? undefined : hub} />}
      <CatalogueSheet open={catalogue} onOpenChange={setCatalogue} />
    </div>
  );
}

function rank(s: StockStatus): number {
  return s === "out" ? 0 : s === "low" ? 1 : 2;
}

/** On hand against the minimum: the bar fills to twice the minimum, with a tick at the minimum. */
function StockBar({ qty, min, status, unit }: { qty: number; min: number; status: StockStatus; unit: string }) {
  const scale = Math.max(min * 2, qty, 1);
  const fill = Math.max(0, Math.min(1, qty / scale)) * 100;
  const tick = (min / scale) * 100;
  const color = status === "out" ? "bg-status-danger" : status === "low" ? "bg-status-warning" : "bg-status-success";
  return (
    <div className="flex items-center gap-2">
      <div className="bg-muted relative h-2 w-28 shrink-0 rounded-full" aria-hidden>
        <div className={cn("h-2 rounded-full", color)} style={{ width: `${fill}%` }} />
        {min > 0 && <div className="bg-foreground/60 absolute -top-0.5 h-3 w-0.5" style={{ left: `${tick}%` }} />}
      </div>
      <span className="text-xs whitespace-nowrap tabular-nums">
        <span className="font-semibold">{fmtNum(qty, Number.isInteger(qty) ? 0 : 1)}</span>
        <span className="text-muted-foreground">
          {" "}
          / {fmtNum(min)} {unit}
        </span>
      </span>
    </div>
  );
}
