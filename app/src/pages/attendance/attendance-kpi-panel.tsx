import type { ReactNode } from "react";
import type { Tone } from "@/components/common/stat-card";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { fmtNum } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { AttendanceKpis, KpiItem, KpiKey } from "./attendance-meta";

const VALUE_TONE: Record<Tone, string> = {
  neutral: "text-foreground",
  info: "text-status-info",
  success: "text-status-success",
  warning: "text-status-warning",
  high: "text-status-high",
  danger: "text-status-danger",
};

/** The same box as the KPI tiles elsewhere (StatCard): card border, ring when selected. */
const tile = (active: boolean | undefined, clickable: boolean) =>
  cn("bg-card rounded-lg border px-3 py-2 text-left shadow-xs", clickable && "hover:border-ring/60 cursor-pointer transition-colors", active && "border-ring ring-ring/30 ring-2");

/** "Contractual (vendor)" → "Contractual". */
const short = (l: string) => l.replace(/\s*\(.*\)$/, "");

/**
 * The attendance KPI panel (Attendance and Drivers pages): total with the
 * own / contractual split, rostered and present (each split, with how many of
 * the rostered own and contract staff are here), then the status row. Total
 * shows everyone again and each status box filters the list below it; Rostered
 * and Present are information boxes, focusable so their definition also shows
 * on keyboard focus.
 */
export function AttendanceKpiPanel({
  title,
  subtitle,
  k,
  items,
  ownLabel = "Own",
  contractLabel = "Contractual",
  unit = "people",
  source,
  active,
  onPick,
  onAll,
}: {
  title: string;
  subtitle: string;
  k: AttendanceKpis;
  items: KpiItem[];
  ownLabel?: string;
  contractLabel?: string;
  /** "people" or "person-days", for the rostered line. */
  unit?: string;
  /** Where the punches come from; added to the Present definition. */
  source?: string;
  active?: KpiKey | "present" | "all";
  onPick: (key: KpiKey) => void;
  /** Clicking Total / Rostered: clear the filter. */
  onAll?: () => void;
}) {
  const own = short(ownLabel);
  const contract = short(contractLabel);
  return (
    <section className="space-y-2" aria-label={title}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-sm font-bold">{title}</h2>
        {subtitle && <span className="text-muted-foreground text-xs">{subtitle}</span>}
      </div>

      <div className="grid gap-2 sm:grid-cols-3">
        <Box label="Total" info="Rostered + on leave + weekly off." active={active === "all"} onClick={onAll}>
          <div className="flex items-baseline gap-2">
            <Big>{fmtNum(k.total)}</Big>
            {unit !== "people" && <span className="text-muted-foreground text-xs">{unit} · {fmtNum(k.people)} people</span>}
          </div>
          <Split own={own} contract={contract} a={k.totalSplit.own} b={k.totalSplit.contract} />
        </Box>
        <Box label="Rostered" info="Expected to work (not on leave or weekly off).">
          <div className="flex items-baseline gap-2">
            <Big>{fmtNum(k.rostered)}</Big>
            <span className="text-muted-foreground text-xs">
              {k.rosteredPct}% of {unit === "people" ? "workforce" : unit}
            </span>
          </div>
          <Split own={own} contract={contract} a={k.rosteredSplit.own} b={k.rosteredSplit.contract} />
        </Box>
        <Box label="Present" info={`Turned up: in, out, full day or a missed punch. % = present ÷ rostered.${source ? ` ${source}` : ""}`}>
          <Big className="text-status-success">{fmtNum(k.present)}</Big>
          <Split own={own} contract={contract} a={k.presentSplit.own} b={k.presentSplit.contract} pctA={k.ownUtilisationPct} pctB={k.contractUtilisationPct} />
        </Box>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
        {items.map((it) => (
          <Hint key={it.key} text={it.info}>
            <button type="button" onClick={() => onPick(it.key)} aria-pressed={active === it.key} className={tile(active === it.key, true)}>
              <div className="text-muted-foreground truncate text-xs font-medium">{it.label}</div>
              <div className={cn("text-xl leading-tight font-bold tabular-nums", VALUE_TONE[it.tone])}>{fmtNum(it.value)}</div>
              {it.caption && <div className="text-muted-foreground truncate text-[11px]">{it.caption}</div>}
            </button>
          </Hint>
        ))}
      </div>
    </section>
  );
}

function Big({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cn("text-2xl leading-tight font-bold tabular-nums", className)}>{children}</span>;
}

/** Own / contractual line; the percentages are present ÷ rostered for each group. Label colours are the Overview's categorical blue / copper, not status colours. */
function Split({ own, contract, a, b, pctA, pctB }: { own: string; contract: string; a: number; b: number; pctA?: number; pctB?: number }) {
  return (
    <div className="mt-1 flex flex-wrap gap-x-3 text-xs tabular-nums">
      <span>
        <span className="text-kpi-sub-1 font-semibold">{own}</span> {fmtNum(a)}
        {pctA !== undefined && <span className="text-muted-foreground"> · {pctA}% present</span>}
      </span>
      <span>
        <span className="text-kpi-sub-2 font-semibold">{contract}</span> {fmtNum(b)}
        {pctB !== undefined && <span className="text-muted-foreground"> · {pctB}% present</span>}
      </span>
    </div>
  );
}

function Box({ label, info, children, onClick, active }: { label: string; info: string; children: ReactNode; onClick?: () => void; active?: boolean }) {
  const body = (
    <>
      <div className="text-muted-foreground text-xs font-medium">{label}</div>
      {children}
    </>
  );
  return (
    <Hint text={info}>
      {onClick ? (
        <button type="button" className={tile(active, true)} onClick={onClick}>
          {body}
        </button>
      ) : (
        <div tabIndex={0} className={tile(active, false)}>
          {body}
        </div>
      )}
    </Hint>
  );
}

/** The box's one-line definition, shown on hover (or keyboard focus). */
function Hint({ text, children }: { text: string; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side="top" className="max-w-60 text-xs">
        {text}
      </TooltipContent>
    </Tooltip>
  );
}
