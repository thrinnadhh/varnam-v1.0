"use client";

import { cn } from "@/lib/utils";
import type { VisualStatusKey } from "@/lib/status-tokens";

const DOT_COLOR: Record<VisualStatusKey, string> = {
  available: "bg-[#059669]",
  active: "bg-[#059669]",
  pending_unclip: "bg-[#D97706] animate-pulse",
  low_stock: "bg-[#D97706]",
  sold_freed: "bg-[#64748B]",
  completed: "bg-[#64748B]",
  deactivated: "bg-[#DC2626]",
  moved: "bg-[#0284C7]",
  picked: "bg-[#B45309]",
  reserved: "bg-violet-600",
};

const BORDER_COLOR: Record<VisualStatusKey, string> = {
  available: "border-[#059669]/35",
  active: "border-[#059669]/35",
  pending_unclip: "border-[#D97706]/55 bg-[#FFFBEB]",
  low_stock: "border-[#D97706]/45 bg-[#FFFBEB]",
  sold_freed: "border-[#CBD5E1] bg-[#F1F5F9] text-[#64748B]",
  completed: "border-[#CBD5E1] bg-[#F1F5F9] text-[#64748B]",
  deactivated: "border-[#DC2626]/45 bg-[#FEF2F2] text-[#DC2626]",
  moved: "border-[#0284C7]/45 bg-[#F0F9FF] text-[#0284C7]",
  picked: "border-[#B45309]/55 bg-[#FEF3C7] text-[#B45309]",
  reserved: "border-violet-300 bg-violet-50 text-violet-800",
};

interface HangTagChipProps {
  tagCode: string;
  status?: VisualStatusKey;
  size?: "sm" | "md";
  className?: string;
}

/**
 * Signature tactile cardstock hang-tag chip with a punched eyelet circle,
 * JetBrains Mono bold Tag ID, and semantic status dot.
 */
export function HangTagChip({
  tagCode,
  status = "available",
  size = "sm",
  className,
}: HangTagChipProps) {
  return (
    <span
      className={cn(
        "relative inline-flex items-center gap-1.5 rounded-r-md rounded-l-full border bg-white font-mono font-semibold tracking-tight text-[#1C1917] shadow-[0_1px_2px_rgba(28,25,23,0.06)] whitespace-nowrap",
        size === "sm" ? "px-2 py-0.5 text-[10px]" : "px-2.5 py-1 text-xs",
        BORDER_COLOR[status],
        className
      )}
    >
      {/* Punched eyelet circle */}
      <span
        aria-hidden="true"
        className={cn(
          "shrink-0 rounded-full border border-[#D6CBBC] bg-[#FAF7F2] shadow-inner",
          size === "sm" ? "h-2 w-2" : "h-2.5 w-2.5"
        )}
      />
      <span className="tabular-nums">{tagCode}</span>
      <span
        aria-hidden="true"
        className={cn(
          "shrink-0 rounded-full",
          size === "sm" ? "h-1.5 w-1.5" : "h-2 w-2",
          DOT_COLOR[status]
        )}
      />
    </span>
  );
}
