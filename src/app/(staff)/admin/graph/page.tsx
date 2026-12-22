"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Layers, Loader2, ArrowRight } from "lucide-react";
import { RouteGuard } from "@/components/rbac/RouteGuard";
import { formatInr } from "@/lib/billing-math";
import type { DressGroupWithCounts } from "@/types/database";

function StyleGraphIndexInner() {
  const [groups, setGroups] = useState<DressGroupWithCounts[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch("/api/inventory/groups", { cache: "no-store" })
      .then(async (r) => (await r.json()) as { groups?: DressGroupWithCounts[] })
      .then((d) => setGroups(d.groups ?? []))
      .finally(() => setLoading(false));
  }, []);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="font-serif text-2xl font-semibold text-[var(--ink)]">Style Graph</h1>
        <p className="text-xs text-[var(--muted)]">
          Select any Dress Group to open its interactive Hub-and-Nodes canvas and ghost move trails.
        </p>
      </div>

      {loading ? (
        <div className="flex items-center justify-center gap-2 py-12 text-xs text-[var(--muted)]">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading groups...
        </div>
      ) : groups.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[var(--line)] bg-white p-10 text-center">
          <Layers className="mx-auto h-8 w-8 text-[var(--muted)]" />
          <p className="mt-2 text-sm font-semibold">No style groups yet</p>
          <p className="mt-1 text-xs text-[var(--muted)]">
            Create your first group in Intake to visualize pieces on the Hub-and-Nodes graph.
          </p>
          <Link
            href="/intake"
            className="mt-4 inline-flex items-center gap-1 rounded-xl bg-[var(--ink)] px-4 py-2 text-xs font-semibold text-white"
          >
            Go to Intake
          </Link>
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {groups.map((g) => (
            <Link
              key={g.id}
              href={`/admin/groups/${g.id}`}
              className="group rounded-2xl border border-[var(--line)] bg-white p-4 transition hover:border-[#B45309] hover:shadow-sm"
            >
              <div className="flex items-start justify-between">
                <span className="font-mono text-xs font-bold text-[#B45309]">{g.group_code}</span>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                    g.derived_status === "active"
                      ? "bg-emerald-50 text-emerald-700"
                      : "bg-slate-100 text-slate-600"
                  }`}
                >
                  {g.available_count} / {g.total_count} left
                </span>
              </div>
              <h2 className="mt-2 text-sm font-bold text-[var(--ink)]">{g.title}</h2>
              <p className="mt-1 text-xs text-[var(--muted)]">{formatInr(g.base_price)}</p>
              <div className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-[var(--accent)] group-hover:translate-x-0.5 transition">
                Open Hub Graph <ArrowRight className="h-3.5 w-3.5" />
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

export default function AdminGraphPage() {
  return (
    <RouteGuard requiredPermission="inventory:graph_view">
      <StyleGraphIndexInner />
    </RouteGuard>
  );
}
