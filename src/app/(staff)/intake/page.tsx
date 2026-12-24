"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Loader2 } from "lucide-react";
import { RapidPairWorkflow } from "@/components/intake/RapidPairWorkflow";
import { BulkPhotoQueue } from "@/components/intake/BulkPhotoQueue";
import { DressTaggingTable } from "@/components/intake/DressTaggingTable";
import { CsvImportWizard } from "@/components/intake/CsvImportWizard";
import { RouteGuard } from "@/components/rbac/RouteGuard";
import { apiFetch, ApiError } from "@/lib/api/client";
import type { DressGroupWithCounts } from "@/types/database";

function LiveIntakeContent() {
  const searchParams = useSearchParams();
  const initialTag = searchParams.get("tag") || "";
  const [tab, setTab] = useState<"table" | "rapid" | "bulk" | "csv">(initialTag ? "rapid" : "table");
  const [groups, setGroups] = useState<DressGroupWithCounts[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadGroups = useCallback(async () => {
    setError(null);
    try {
      const data = await apiFetch<{ groups?: DressGroupWithCounts[] }>("/api/inventory/groups");
      setGroups(data.groups ?? []);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to load style groups");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadGroups();
  }, [loadGroups]);

  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <div>
        <h1 className="font-serif text-2xl font-semibold text-[var(--ink)]">
          Dress &amp; Tagging Workspace
        </h1>
        <p className="text-xs text-[var(--muted)]">
          Inline WebP uploads to Cloudflare R2, readable QR Tag IDs (Scan / Manual ID / Auto-Assign), and hybrid shelf presets.
        </p>
      </div>

      <div className="grid grid-cols-2 gap-1 rounded-2xl border border-[var(--line)] bg-white p-1 sm:grid-cols-4">
        <button
          type="button"
          onClick={() => setTab("table")}
          className={`min-h-[44px] rounded-xl text-xs font-semibold transition ${
            tab === "table" ? "bg-[var(--ink)] text-white" : "text-[var(--muted)]"
          }`}
        >
          Tagging Table
        </button>
        <button
          type="button"
          onClick={() => setTab("rapid")}
          className={`min-h-[44px] rounded-xl text-xs font-semibold transition ${
            tab === "rapid" ? "bg-[var(--ink)] text-white" : "text-[var(--muted)]"
          }`}
        >
          Single / Rapid
        </button>
        <button
          type="button"
          onClick={() => setTab("bulk")}
          className={`min-h-[44px] rounded-xl text-xs font-semibold transition ${
            tab === "bulk" ? "bg-[var(--ink)] text-white" : "text-[var(--muted)]"
          }`}
        >
          Bulk Photos
        </button>
        <button
          type="button"
          onClick={() => setTab("csv")}
          className={`min-h-[44px] rounded-xl text-xs font-semibold transition ${
            tab === "csv" ? "bg-[var(--ink)] text-white" : "text-[var(--muted)]"
          }`}
        >
          CSV Upload
        </button>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700">
          {error}
        </div>
      )}

      {tab === "table" ? (
        <DressTaggingTable />
      ) : tab === "csv" ? (
        <CsvImportWizard onOpenTaggingTable={() => setTab("table")} />
      ) : loading ? (
        <div className="flex items-center justify-center gap-2 rounded-2xl border border-[var(--line)] bg-white py-12 text-xs text-[var(--muted)]">
          <Loader2 className="h-4 w-4 animate-spin" />
          Loading style groups...
        </div>
      ) : tab === "rapid" ? (
        <RapidPairWorkflow
          groups={groups}
          initialTag={initialTag}
          onGroupCreated={() => void loadGroups()}
        />
      ) : (
        <BulkPhotoQueue groups={groups} onComplete={() => void loadGroups()} />
      )}
    </div>
  );
}

export default function IntakePage() {
  return (
    <RouteGuard requiredPermission="inventory:intake">
      <Suspense fallback={<div className="p-6 text-sm text-[var(--muted)]">Loading intake...</div>}>
        <LiveIntakeContent />
      </Suspense>
    </RouteGuard>
  );
}
