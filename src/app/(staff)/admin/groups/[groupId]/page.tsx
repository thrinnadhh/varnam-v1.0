"use client";

import { use, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Loader2 } from "lucide-react";
import { GroupHubGraph, type GraphPayload } from "@/components/admin/GroupHubGraph";
import { apiFetch } from "@/lib/api/client";

export default function GroupGraphPage({
  params,
}: {
  params: Promise<{ groupId: string }>;
}) {
  const { groupId } = use(params);
  const [payload, setPayload] = useState<GraphPayload | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiFetch<GraphPayload>(`/api/inventory/groups/${groupId}/graph`);
      setPayload(data);
    } catch {
      setPayload(null);
    } finally {
      setLoading(false);
    }
  }, [groupId]);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading) {
    return (
      <div className="flex items-center justify-center gap-2 py-20 text-xs text-[var(--muted)]">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading Style Graph...
      </div>
    );
  }

  if (!payload) {
    return (
      <div className="rounded-2xl border border-[var(--line)] bg-white p-10 text-center text-sm">
        Group not found.{" "}
        <Link href="/admin/graph" className="font-semibold text-[var(--accent)] underline">
          Back to Style Graph
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <Link href="/admin/graph" className="inline-flex items-center gap-1 text-xs text-[var(--muted)] hover:text-[var(--ink)]">
            <ArrowLeft className="h-3.5 w-3.5" /> All Groups
          </Link>
          <h1 className="font-serif text-2xl font-semibold">
            {payload.hub.group_code} — {payload.hub.title}
          </h1>
        </div>
      </div>
      <GroupHubGraph graph={payload} onMutated={() => void load()} />
    </div>
  );
}
