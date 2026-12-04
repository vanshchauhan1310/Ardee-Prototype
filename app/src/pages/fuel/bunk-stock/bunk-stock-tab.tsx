import { useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { Download, Fuel, Info, X } from "lucide-react";
import { Pill } from "@/components/common/badges";
import { FilterBar, FilterSelect, SearchInput } from "@/components/common/filters";
import { PlateText } from "@/components/common/plate";
import { SimpleTable, type Column } from "@/components/common/simple-table";
import { StatCard } from "@/components/common/stat-card";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { SITES, getSite } from "@/config/sites";
import { bunkViews, issueVariance, isVarianceFlag, type BunkView, type FuelMove } from "@/data/inventory";
import { formatPlate } from "@/data/plates";
import { csvName, downloadCsv, toCsv, type CsvColumn } from "@/lib/csv";
import { fmtDateTime, fmtL, fmtNum, fmtWhen, pct } from "@/lib/format";
import { useFilters } from "@/store/filters";
import { useInventory } from "@/store/inventory";
import { inSite } from "@/store/selectors";
import { useCanEditInventory } from "@/pages/workshop/access";
import { BunkSheet } from "./bunk-sheet";
import { ReceiveFuelDialog } from "./receive-fuel-dialog";
import { BUNK_STATUS, barrelStockText, deliveryBarrels, deliveryText, fmtRs, fmtSigned, receiptValue, runningBalances, stockBarClass, storageLabel, variancePct } from "./bunk-shared";

type SubTab = "bunks" | "ledger" | "reconciliation";
type Kind = "all" | FuelMove["kind"];
type ReconShow = "all" | "flagged" | "sensor" | "nosensor";

const norm = (s: string) => s.toLowerCase().replace(/[\s-]/g, "");

/**
 * Bunk stock (a tab on Fuel & Energy): diesel at the site fuel stores (a tank,
 * or a barrel store of drums), their ledger and meter-vs-sensor reconciliation.
 */
export function BunkStockTab() {
  const { site, range, now, siteText, rangeText } = useFilters();
  const nowMs = now.getTime();
  const inv = useInventory();
  const [tab, setTab] = useState<SubTab>("bunks");
  const [reorderOnly, setReorderOnly] = useState(false);
  const [bunkPick, setBunkFilter] = useState<string>("all");
  const [kind, setKind] = useState<Kind>("all");
  const [search, setSearch] = useState("");
  const [reconShow, setReconShow] = useState<ReconShow>("all");
  const [openBunk, setOpenBunk] = useState<string | null>(null);
  const [receiving, setReceiving] = useState(false);
  const canEdit = useCanEditInventory();

  // As of now, or the latest delivery just logged (the shared clock ticks every 30 s).
  const asOf = Math.max(nowMs, inv.fuelMoves.at(-1)?.time ?? 0);
  const bunks = useMemo(() => bunkViews(inv.bunks.filter((b) => inSite(b.siteId, site)), inv.openingFuel, inv.fuelMoves, asOf), [inv, site, asOf]);
  const bunkIds = useMemo(() => new Set(bunks.map((b) => b.id)), [bunks]);
  const bunkName = useMemo(() => new Map(inv.bunks.map((b) => [b.id, b.name])), [inv.bunks]);
  const bunkById = useMemo(() => new Map(inv.bunks.map((b) => [b.id, b])), [inv.bunks]);
  const noBunkSites = SITES.filter((s) => inSite(s.id, site) && !inv.bunks.some((b) => b.siteId === s.id));
  // A bunk picked under another site filter falls back to all.
  const bunkFilter = bunkIds.has(bunkPick) ? bunkPick : "all";
  const balances = useMemo(() => runningBalances(inv.openingFuel, inv.fuelMoves), [inv.openingFuel, inv.fuelMoves]);

  // Every move at a bunk in scope, in the date range, newest first.
  // A range ending now stretches to the latest delivery just logged.
  const rangeTo = range.to.getTime() >= nowMs - 60_000 ? Math.max(range.to.getTime(), asOf) : range.to.getTime();
  const scopedMoves = useMemo(
    () => inv.fuelMoves.filter((m) => bunkIds.has(m.bunkId) && m.time >= range.from.getTime() && m.time <= rangeTo).reverse(),
    [inv.fuelMoves, bunkIds, range, rangeTo],
  );
  const receipts = scopedMoves.filter((m) => m.kind === "receipt");
  const issues = scopedMoves.filter((m) => m.kind === "issue");
  const flagged = issues.filter((m) => isVarianceFlag(m));

  // KPIs
  const stockL = bunks.reduce((s, b) => s + b.stockL, 0);
  const capacityL = bunks.reduce((s, b) => s + b.capacityL, 0);
  const dailyL = bunks.reduce((s, b) => s + b.avgDailyIssueL, 0);
  const cover = dailyL > 0 ? stockL / dailyL : Infinity;
  const receivedL = receipts.reduce((s, m) => s + m.litres, 0);
  const receivedRs = receipts.reduce((s, m) => s + receiptValue(m), 0);
  const issuedL = issues.reduce((s, m) => s + m.litres, 0);
  const needReorder = bunks.filter((b) => b.status !== "ok");
  const critical = needReorder.filter((b) => b.status === "critical").length;

  // Stores table
  const bunkRows = reorderOnly ? needReorder : bunks;

  // Ledger
  const q = norm(search.trim());
  const ledger = useMemo(
    () =>
      scopedMoves.filter(
        (m) =>
          (bunkFilter === "all" || m.bunkId === bunkFilter) &&
          (kind === "all" || m.kind === kind) &&
          (!q || (m.vehicleId && (norm(m.vehicleId).includes(q) || norm(formatPlate(m.vehicleId)).includes(q))) || (m.supplier && norm(m.supplier).includes(q)) || (m.invoice && norm(m.invoice).includes(q))),
      ),
    [scopedMoves, bunkFilter, kind, q],
  );

  // Reconciliation
  const withSensor = issues.filter((m) => m.sensorL !== undefined);
  const reconRows = useMemo(
    () =>
      issues.filter((m) => {
        if (bunkFilter !== "all" && m.bunkId !== bunkFilter) return false;
        if (q && !(m.vehicleId && (norm(m.vehicleId).includes(q) || norm(formatPlate(m.vehicleId)).includes(q)))) return false;
        if (reconShow === "flagged") return isVarianceFlag(m);
        if (reconShow === "sensor") return m.sensorL !== undefined;
        if (reconShow === "nosensor") return m.sensorL === undefined;
        return true;
      }),
    [issues, bunkFilter, q, reconShow],
  );
  const meterL = withSensor.reduce((s, m) => s + m.litres, 0);
  const sensorL = withSensor.reduce((s, m) => s + (m.sensorL ?? 0), 0);

  const goLedger = (k: Kind) => {
    setKind(k);
    setTab("ledger");
  };

  const bunkColumns: Column<BunkView>[] = [
    {
      key: "name",
      header: "Store",
      cell: (b) => (
        <div>
          <div className="font-medium">{b.name}</div>
          <div className="text-muted-foreground text-xs">
            {b.id} · {getSite(b.siteId).location} · {storageLabel(b)}
          </div>
        </div>
      ),
    },
    {
      key: "stock",
      header: "Stock",
      cell: (b) => (
        <div className="flex items-center gap-2">
          <div className="bg-muted h-2 w-24 overflow-hidden rounded-full" role="meter" aria-valuenow={b.pct} aria-valuemin={0} aria-valuemax={100} aria-label={`${b.name} stock`}>
            <div className={`h-full rounded-full ${stockBarClass(b.pct, b.reorderPct)}`} style={{ width: `${Math.min(100, b.pct)}%` }} />
          </div>
          <span className="text-xs whitespace-nowrap tabular-nums">
            {fmtL(b.stockL)} · {b.pct}%
            {b.storage === "barrels" && <span className="text-muted-foreground block">{barrelStockText(b, b.stockL)}</span>}
          </span>
        </div>
      ),
    },
    { key: "cap", header: "Capacity", numeric: true, cell: (b) => fmtL(b.capacityL) },
    {
      key: "reorder",
      header: "Reorder below",
      numeric: true,
      cell: (b) => (
        <span className="whitespace-nowrap">
          {fmtL((b.capacityL * b.reorderPct) / 100)} <span className="text-muted-foreground text-xs">({b.reorderPct}%)</span>
        </span>
      ),
    },
    { key: "daily", header: "Avg daily issue", numeric: true, cell: (b) => fmtL(b.avgDailyIssueL) },
    { key: "cover", header: "Days of cover", numeric: true, cell: (b) => (Number.isFinite(b.daysCover) ? fmtNum(b.daysCover, 1) : "–") },
    {
      key: "last",
      header: "Last delivery",
      cell: (b) =>
        b.lastReceipt ? (
          <div className="text-xs">
            <div className="whitespace-nowrap">
              {fmtWhen(b.lastReceipt.time, nowMs)} · {deliveryText(b, b.lastReceipt.litres)}
            </div>
            <div className="text-muted-foreground">{b.lastReceipt.supplier}</div>
          </div>
        ) : (
          <span className="text-muted-foreground">–</span>
        ),
    },
    { key: "status", header: "Status", cell: (b) => <Pill tone={BUNK_STATUS[b.status].tone}>{BUNK_STATUS[b.status].label}</Pill> },
  ];

  const vehicleOrSupplier = (m: FuelMove) =>
    m.vehicleId ? (
      <Link to={`/vehicles/${m.vehicleId}`} onClick={(e) => e.stopPropagation()} className="hover:opacity-80">
        <PlateText plate={m.vehicleId} />
      </Link>
    ) : (
      <span className="text-xs">{m.supplier ?? "–"}</span>
    );

  const ledgerColumns: Column<FuelMove>[] = [
    { key: "t", header: "Time", cell: (m) => <span className="whitespace-nowrap tabular-nums">{fmtWhen(m.time, nowMs)}</span> },
    { key: "bunk", header: "Store", cell: (m) => <span className="whitespace-nowrap">{bunkName.get(m.bunkId) ?? m.bunkId}</span> },
    { key: "k", header: "Type", cell: (m) => <Pill tone={m.kind === "receipt" ? "success" : "info"}>{m.kind === "receipt" ? "Receipt" : "Issue"}</Pill> },
    {
      key: "l",
      header: "Litres",
      numeric: true,
      cell: (m) => {
        const barrels = deliveryBarrels(bunkById.get(m.bunkId), m);
        return (
          <span className={m.kind === "receipt" ? "text-status-success" : undefined}>
            {m.kind === "receipt" ? "+" : "−"}
            {fmtNum(m.litres, 1)}
            {barrels !== undefined && <span className="text-muted-foreground block text-xs">{deliveryText(bunkById.get(m.bunkId), m.litres)}</span>}
          </span>
        );
      },
    },
    { key: "who", header: "Vehicle / supplier", cell: vehicleOrSupplier },
    { key: "inv", header: "Invoice", cell: (m) => <span className="text-xs whitespace-nowrap">{m.invoice ?? "–"}</span> },
    { key: "rate", header: "₹ / L", numeric: true, cell: (m) => (m.ratePerL ? fmtNum(m.ratePerL, 2) : "–") },
    { key: "val", header: "Value", numeric: true, cell: (m) => (m.kind === "receipt" && m.ratePerL ? fmtRs(receiptValue(m)) : "–") },
    { key: "sens", header: "Sensor L", numeric: true, cell: (m) => (m.sensorL !== undefined ? fmtNum(m.sensorL, 1) : "–") },
    {
      key: "var",
      header: "Variance",
      numeric: true,
      cell: (m) => {
        const v = issueVariance(m);
        if (v === undefined) return "–";
        return <span className={isVarianceFlag(m) ? "text-status-danger font-medium" : undefined}>{fmtSigned(v)} L</span>;
      },
    },
    { key: "bal", header: "Balance", numeric: true, cell: (m) => fmtNum(balances.get(m.id) ?? 0, 1) },
  ];

  const reconColumns: Column<FuelMove>[] = [
    { key: "t", header: "Time", cell: (m) => <span className="whitespace-nowrap tabular-nums">{fmtWhen(m.time, nowMs)}</span> },
    { key: "bunk", header: "Store", cell: (m) => <span className="whitespace-nowrap">{bunkName.get(m.bunkId) ?? m.bunkId}</span> },
    {
      key: "v",
      header: "Vehicle",
      cell: (m) =>
        m.vehicleId ? (
          <Link to={`/fuel-energy?vehicle=${encodeURIComponent(m.vehicleId)}`} className="hover:opacity-80" title="Open fuel history">
            <PlateText plate={m.vehicleId} />
          </Link>
        ) : (
          "–"
        ),
    },
    { key: "meter", header: "Meter L", numeric: true, cell: (m) => fmtNum(m.litres, 1) },
    { key: "sens", header: "Sensor L", numeric: true, cell: (m) => (m.sensorL !== undefined ? fmtNum(m.sensorL, 1) : "–") },
    {
      key: "varL",
      header: "Variance L",
      numeric: true,
      cell: (m) => {
        const v = issueVariance(m);
        return v === undefined ? "–" : <span className={isVarianceFlag(m) ? "text-status-danger font-medium" : undefined}>{fmtSigned(v)}</span>;
      },
    },
    {
      key: "varP",
      header: "Variance %",
      numeric: true,
      cell: (m) => {
        const p = variancePct(m);
        return p === undefined ? "–" : <span className={isVarianceFlag(m) ? "text-status-danger font-medium" : undefined}>{fmtSigned(p)}%</span>;
      },
    },
    {
      key: "st",
      header: "Check",
      cell: (m) =>
        m.sensorL === undefined ? (
          <Pill tone="neutral" dot={false}>
            No sensor
          </Pill>
        ) : isVarianceFlag(m) ? (
          <Pill tone="danger">Variance — review needed</Pill>
        ) : (
          <Pill tone="success">Matches</Pill>
        ),
    },
  ];

  const exportCsv = () => {
    const cols: CsvColumn<FuelMove>[] = [
      { header: "Time", value: (m) => fmtDateTime(m.time) },
      { header: "Store", value: (m) => bunkName.get(m.bunkId) ?? m.bunkId },
      { header: "Storage", value: (m) => { const b = bunkById.get(m.bunkId); return b ? storageLabel(b) : ""; } },
      { header: "Type", value: (m) => (m.kind === "receipt" ? "Receipt" : "Issue") },
      { header: "Litres", value: (m) => m.litres },
      { header: "Barrels delivered", value: (m) => deliveryBarrels(bunkById.get(m.bunkId), m) ?? "" },
      { header: "Vehicle", value: (m) => (m.vehicleId ? formatPlate(m.vehicleId) : "") },
      { header: "Supplier", value: (m) => m.supplier ?? "" },
      { header: "Invoice", value: (m) => m.invoice ?? "" },
      { header: "Rate (Rs/L)", value: (m) => m.ratePerL ?? "" },
      { header: "Value (Rs)", value: (m) => (m.kind === "receipt" && m.ratePerL ? Math.round(receiptValue(m)) : "") },
      { header: "Sensor (L)", value: (m) => m.sensorL ?? "" },
      { header: "Variance (L)", value: (m) => issueVariance(m) ?? "" },
      { header: "Check", value: (m) => (m.kind !== "issue" ? "" : m.sensorL === undefined ? "No sensor" : isVarianceFlag(m) ? "Variance (review needed)" : "Matches") },
      { header: "Balance after (L)", value: (m) => balances.get(m.id) ?? "" },
    ];
    const filters = [
      bunkFilter !== "all" ? `Store: ${bunkName.get(bunkFilter)}` : "",
      kind !== "all" ? `Type: ${kind === "receipt" ? "Receipts" : "Issues"}` : "",
      search.trim() ? `Search: ${search.trim()}` : "",
    ].filter(Boolean);
    downloadCsv(csvName("fuel-storage-ledger"), toCsv(cols, ledger, [`Fuel & Energy · Fuel storage ledger · ${siteText} · ${rangeText}${filters.length ? ` · ${filters.join(" · ")}` : ""}`]));
  };

  const bunkOptions = [{ value: "all", label: "All stores" }, ...bunks.map((b) => ({ value: b.id, label: b.name }))];
  const noBunkNote = noBunkSites.length > 0 && (
    <p className="text-muted-foreground text-xs">
      {noBunkSites.map((s) => s.name).join(", ")} {noBunkSites.length === 1 ? "refuels" : "refuel"} at an outside pump (no fuel store).
    </p>
  );

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <StatCard
          label="Stock now"
          value={bunks.length ? fmtL(stockL) : "–"}
          sub={bunks.length ? `${pct(stockL, capacityL)}% full · ${bunks.length} ${bunks.length === 1 ? "store" : "stores"}` : "No fuel store"}
          hint={bunks.length ? `Diesel in the site's fuel stores now, of ${fmtL(capacityL)} capacity.` : "This site refuels at an outside pump."}
          onClick={() => (setReorderOnly(false), setTab("bunks"))}
          active={tab === "bunks" && !reorderOnly}
        />
        <StatCard label="Days of cover" value={Number.isFinite(cover) ? fmtNum(cover, 1) : "–"} sub={dailyL > 0 ? `at ${fmtL(dailyL)} / day` : "No issues in 7 days"} hint="Stock now divided by the average daily issue over the last 7 days." />
        <StatCard label="Received" value={fmtL(receivedL)} sub={`${fmtRs(receivedRs)} · ${receipts.length} ${receipts.length === 1 ? "delivery" : "deliveries"}`} hint="Diesel delivered into the fuel stores in the range." tone="success" onClick={() => goLedger("receipt")} active={tab === "ledger" && kind === "receipt"} />
        <StatCard label="Issued" value={fmtL(issuedL)} sub={`${fmtNum(issues.length)} refuels`} hint="Diesel dispensed from the fuel stores to vehicles in the range." onClick={() => goLedger("issue")} active={tab === "ledger" && kind === "issue"} />
        <StatCard
          label="Stores to reorder"
          value={needReorder.length}
          sub={critical ? `${critical} critical` : `of ${bunks.length}`}
          hint="Fuel stores below their reorder level. Critical = below half of it."
          tone={critical ? "danger" : needReorder.length ? "warning" : "neutral"}
          onClick={() => (setReorderOnly(true), setTab("bunks"))}
          active={tab === "bunks" && reorderOnly}
        />
        <StatCard
          label="Variances to review"
          value={flagged.length}
          sub={`of ${fmtNum(withSensor.length)} sensor refuels`}
          hint="Refuels where the store meter dispensed noticeably more than the vehicle's fuel sensor saw go in (at least 5 L and 3%). Review needed: check the store register and the driver."
          tone={flagged.length ? "danger" : "neutral"}
          onClick={() => (setReconShow("flagged"), setTab("reconciliation"))}
          active={tab === "reconciliation" && reconShow === "flagged"}
        />
      </div>

      <Tabs value={tab} onValueChange={(v) => setTab(v as SubTab)}>
        <div className="flex flex-wrap items-center gap-2">
          <TabsList>
            <TabsTrigger value="bunks">Stores ({bunks.length})</TabsTrigger>
            <TabsTrigger value="ledger">Ledger ({fmtNum(scopedMoves.length)})</TabsTrigger>
            <TabsTrigger value="reconciliation">Reconciliation</TabsTrigger>
          </TabsList>
          <FilterBar>
            {tab !== "bunks" && <FilterSelect label="Store" value={bunkFilter} onChange={setBunkFilter} options={bunkOptions} />}
            {tab === "ledger" && (
              <FilterSelect
                label="Type"
                value={kind}
                onChange={setKind}
                options={[
                  { value: "all", label: "All" },
                  { value: "receipt", label: "Receipts" },
                  { value: "issue", label: "Issues" },
                ]}
              />
            )}
            {tab === "reconciliation" && (
              <FilterSelect
                label="Show"
                value={reconShow}
                onChange={setReconShow}
                options={[
                  { value: "all", label: "All issues" },
                  { value: "flagged", label: "Variances to review" },
                  { value: "sensor", label: "With fuel sensor" },
                  { value: "nosensor", label: "No sensor" },
                ]}
              />
            )}
            {tab !== "bunks" && <SearchInput value={search} onChange={setSearch} placeholder={tab === "ledger" ? "Vehicle, supplier or invoice" : "Search vehicle"} />}
          </FilterBar>
          {canEdit && bunks.length > 0 && (
            <Button size="sm" className="ml-auto" onClick={() => setReceiving(true)}>
              <Fuel className="size-4" aria-hidden /> Receive fuel
            </Button>
          )}
          {tab === "ledger" && (
            <Button variant="outline" size="sm" className={canEdit && bunks.length > 0 ? undefined : "ml-auto"} onClick={exportCsv}>
              <Download className="size-4" aria-hidden /> Export CSV
            </Button>
          )}
        </div>

        <TabsContent value="bunks" className="mt-3 space-y-2">
          {reorderOnly && (
            <div className="flex items-center gap-2 text-xs">
              <span className="text-muted-foreground">Showing stores below their reorder level.</span>
              <Button variant="ghost" size="sm" className="h-6 px-2 text-xs" onClick={() => setReorderOnly(false)}>
                <X className="size-3" aria-hidden /> Show all
              </Button>
            </div>
          )}
          <SimpleTable
            columns={bunkColumns}
            rows={bunkRows}
            rowKey={(b) => b.id}
            onRowClick={(b) => setOpenBunk(b.id)}
            empty={reorderOnly ? "No store is below its reorder level." : "No fuel store in this scope."}
          />
          {noBunkNote}
          <p className="text-muted-foreground text-xs">
            Each store is a fuel tank or fuel barrels (drums); stock and capacity are in litres, with full barrels shown for fuel barrels. Average daily issue is over the last 7 days; days
            of cover = stock ÷ that rate. Click a store for its stock chart and ledger.
          </p>
        </TabsContent>

        <TabsContent value="ledger" className="mt-3 space-y-2">
          <SimpleTable columns={ledgerColumns} rows={ledger} rowKey={(m) => m.id} onRowClick={(m) => setOpenBunk(m.bunkId)} empty="No deliveries or refuels for these filters." />
          {noBunkNote}
          <p className="text-muted-foreground text-xs">
            Litres. Deliveries to fuel barrels are whole barrels. Issues are what the store&apos;s meter dispensed; sensor litres are what the vehicle&apos;s fuel sensor saw go in. Balance is the
            store&apos;s stock after the entry.
          </p>
        </TabsContent>

        <TabsContent value="reconciliation" className="mt-3 space-y-3">
          <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
            <Fact label="Refuels with a fuel sensor" value={`${fmtNum(withSensor.length)} of ${fmtNum(issues.length)}`} />
            <Fact label="Meter vs sensor" value={`${fmtL(meterL)} / ${fmtL(sensorL)}`} />
            <Fact label="Net variance" value={`${fmtSigned(meterL - sensorL)} L${sensorL > 0 ? ` · ${fmtSigned(((meterL - sensorL) / sensorL) * 100)}%` : ""}`} />
            <Fact label="Flagged for review" value={<span className={flagged.length ? "text-status-danger" : undefined}>{flagged.length}</span>} />
          </div>
          <div className="text-muted-foreground flex items-start gap-2 rounded-md border border-dashed px-3 py-2 text-xs">
            <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            A variance is flagged for review when the store&apos;s meter dispensed noticeably more than the vehicle's fuel sensor saw go in (at least 5 L and 3%). It is not a confirmed loss until someone
            checks the store register and the driver. Refuels to vehicles without a fuel sensor cannot be reconciled. Sample readings.
          </div>
          <SimpleTable columns={reconColumns} rows={reconRows} rowKey={(m) => m.id} empty="No refuels for these filters." />
        </TabsContent>
      </Tabs>

      <ReceiveFuelDialog open={receiving} onOpenChange={setReceiving} stores={bunks} />
      <BunkSheet bunkId={openBunk} onClose={() => setOpenBunk(null)} />
    </div>
  );
}

function Fact({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="bg-card rounded-md border px-3 py-2">
      <div className="text-muted-foreground text-xs">{label}</div>
      <div className="font-semibold tabular-nums">{value}</div>
    </div>
  );
}
