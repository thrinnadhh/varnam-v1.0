"use client";

import { useStaffSession } from "@/hooks/useStaffSession";

export function BranchSwitcher() {
  const { user } = useStaffSession({ redirectOnUnauth: false });
  if (!user) return null;

  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--line)] bg-[var(--bg)] px-3 py-1 text-xs font-mono font-semibold text-[var(--ink)]">
      {user.shopCode}
      <span className="font-sans font-medium text-[var(--muted)]">· {user.shopName}</span>
    </span>
  );
}
