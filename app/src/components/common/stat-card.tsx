import type { ReactNode } from "react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

export type Tone = "neutral" | "info" | "success" | "warning" | "high" | "danger";

const TONE_TEXT: Record<Tone, string> = {
  neutral: "text-foreground",
  info: "text-status-info",
  success: "text-status-success",
  warning: "text-status-warning",
  high: "text-status-high",
  danger: "text-status-danger",
};

/** A KPI tile. Clickable when `onClick` is given (it then filters the page). `hint`: a short definition, shown on hover. */
export function StatCard({
  label,
  value,
  sub,
  tone = "neutral",
  icon,
  active,
  onClick,
  hint,
}: {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  tone?: Tone;
  icon?: ReactNode;
  active?: boolean;
  onClick?: () => void;
  hint?: ReactNode;
}) {
  const body = (
    <>
      <div className="text-muted-foreground flex items-center gap-1.5 text-xs font-medium">
        {icon}
        {label}
      </div>
      <div className={cn("mt-1 text-2xl font-bold tabular-nums", TONE_TEXT[tone])}>{value}</div>
      {sub && <div className="text-muted-foreground mt-0.5 text-xs">{sub}</div>}
    </>
  );
  const cls = cn(
    // flex-col: a button centres its content vertically, which misaligns cards in a row when one has a longer sub line.
    "bg-card flex flex-col rounded-lg border px-4 py-3 text-left shadow-xs",
    onClick && "hover:border-ring/60 cursor-pointer transition-colors",
    active && "border-ring ring-ring/30 ring-2",
  );
  const card = onClick ? (
    <button type="button" className={cls} onClick={onClick} aria-pressed={active}>
      {body}
    </button>
  ) : (
    <div className={cls}>{body}</div>
  );
  if (!hint) return card;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{card}</TooltipTrigger>
      <TooltipContent side="top" className="max-w-64 text-xs">
        {hint}
      </TooltipContent>
    </Tooltip>
  );
}
