"use client";

import { cn } from "@/lib/utils";
import { STATUS_TOKENS, type VisualStatusKey } from "@/lib/status-tokens";
import { formatInr } from "@/lib/billing-math";

export function StatusBadge({
  status,
  label,
  className,
}: {
  status: VisualStatusKey;
  label?: string;
  className?: string;
}) {
  const tok = STATUS_TOKENS[status];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap",
        tok.badgeClass,
        className
      )}
    >
      <span className={cn("h-1.5 w-1.5 rounded-full", tok.dotClass)} />
      {label ?? tok.label}
    </span>
  );
}

export function PriceTag({
  amount,
  isOverride = false,
  className,
}: {
  amount: number | null;
  isOverride?: boolean;
  className?: string;
}) {
  if (amount === null) {
    return (
      <span className={cn("text-xs font-medium text-[var(--muted)]", className)}>
        Ask staff for price
      </span>
    );
  }
  return (
    <span
      className={cn(
        "tabular-nums font-bold",
        isOverride ? "text-amber-700" : "text-[var(--ink)]",
        className
      )}
    >
      {formatInr(amount)}
    </span>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn("animate-pulse rounded-xl bg-neutral-200/70", className)} />;
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="rounded-3xl border border-dashed border-[var(--line)] bg-white p-10 text-center">
      <p className="text-sm font-bold text-[var(--ink)]">{title}</p>
      <p className="mt-1 text-xs text-[var(--muted)]">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
