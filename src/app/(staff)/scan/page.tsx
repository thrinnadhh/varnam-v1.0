"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { QrCode, Search, AlertCircle, Loader2, ExternalLink, ArrowRight } from "lucide-react";
import { apiFetch, ApiError } from "@/lib/api/client";
import { formatInr } from "@/lib/billing-math";
import { QrScannerModal } from "@/components/floor/QrScannerModal";

interface LookupResponse {
  tag: {
    id: string;
    tag_code: string;
    short_token: string;
    status: string;
  };
  item: {
    id: string;
    size_code: string;
    shelf_note?: string | null;
    status: string;
    design_variants?: {
      id: string;
      color_label: string;
      retail_price: number;
      approval_status?: string;
      image_urls?: string[];
      dress_groups?: { group_code?: string; title?: string };
    };
  } | null;
}

export default function ScanPage() {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [scannerOpen, setScannerOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<LookupResponse | null>(null);

  async function doLookup(raw: string) {
    const trimmed = raw.trim();
    if (!trimmed) return;
    setLoading(true);
    setError(null);
    setResult(null);
    try {
      const data = await apiFetch<LookupResponse>(
        `/api/qr/lookup?q=${encodeURIComponent(trimmed)}`
      );
      setResult(data);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Tag lookup failed");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="mx-auto max-w-lg space-y-5">
      <div>
        <h1 className="font-serif text-2xl font-semibold text-[var(--ink)]">Floor QR Scanner</h1>
        <p className="text-xs text-[var(--muted)]">
          Scan a hang-tag or enter its 4-digit suffix / short token for instant live lookup.
        </p>
      </div>

      <div className="rounded-3xl border border-[var(--line)] bg-white p-5 space-y-3 shadow-xs">
        <button
          type="button"
          onClick={() => setScannerOpen(true)}
          className="flex min-h-[56px] w-full items-center justify-center gap-2 rounded-2xl bg-[var(--ink)] text-sm font-bold text-white"
        >
          <QrCode className="h-5 w-5 text-amber-300" />
          Open Camera Scanner
        </button>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void doLookup(query);
          }}
          className="flex gap-2"
        >
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="0001, VRN-0001, or VQDJXK"
            className="min-h-[48px] min-w-0 flex-1 rounded-xl border border-[var(--line)] px-3.5 text-sm font-mono outline-none focus:border-[var(--accent)]"
          />
          <button
            type="submit"
            disabled={loading}
            aria-label="Lookup QR tag"
            className="inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center rounded-xl bg-[var(--accent)] px-4 text-white"
          >
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
          </button>
        </form>
      </div>

      {error && (
        <div className="flex items-start gap-2 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-700">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {result && (
        <div className="rounded-3xl border border-[var(--line)] bg-white p-5 space-y-4 shadow-xs">
          <div className="flex items-center justify-between">
            <div>
              <p className="font-mono text-lg font-bold text-[var(--ink)]">{result.tag.tag_code}</p>
              <p className="font-mono text-xs text-[var(--muted)]">/q/{result.tag.short_token}</p>
            </div>
            <span
              className={`rounded-full px-3 py-1 text-[11px] font-bold uppercase ${
                result.tag.status === "available"
                  ? "bg-emerald-50 text-emerald-700"
                  : result.tag.status === "assigned"
                  ? "bg-amber-50 text-amber-800"
                  : "bg-rose-50 text-rose-700"
              }`}
            >
              {result.tag.status}
            </span>
          </div>

          {result.item?.design_variants ? (
            <div className="flex gap-3 rounded-2xl bg-[var(--bg)] p-3">
              {result.item.design_variants.image_urls?.[0] && (
                <img
                  src={result.item.design_variants.image_urls[0]}
                  alt={result.item.design_variants.color_label}
                  className="h-24 w-18 rounded-xl object-cover"
                />
              )}
              <div className="flex-1 text-xs space-y-1">
                <p className="font-mono text-[10px] font-bold text-[#B45309]">
                  {result.item.design_variants.dress_groups?.group_code}
                </p>
                <p className="font-semibold text-[var(--ink)]">
                  {result.item.design_variants.color_label} ({result.item.size_code})
                </p>
                <p className="font-bold tabular-nums">
                  {formatInr(result.item.design_variants.retail_price)}
                </p>
                {result.item.design_variants.approval_status === "pending_approval" && (
                  <span className="inline-flex rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-900">
                    Pending Approval
                  </span>
                )}
                {result.item.shelf_note && (
                  <p className="text-[11px] text-[var(--muted)]">Shelf: {result.item.shelf_note}</p>
                )}
              </div>
            </div>
          ) : (
            <div className="rounded-2xl bg-[var(--bg)] p-4 text-xs text-[var(--muted)]">
              This tag is unassigned and ready to pair with a new garment in Intake.
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            <Link
              href={`/q/${result.tag.short_token}`}
              className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-[var(--line)] text-xs font-semibold"
            >
              Customer View <ExternalLink className="h-3.5 w-3.5" />
            </Link>
            {result.tag.status === "available" && (
              <button
                type="button"
                onClick={() => router.push(`/intake?tag=${encodeURIComponent(result.tag.tag_code)}`)}
                className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 text-xs font-semibold text-white"
              >
                Pair in Intake <ArrowRight className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
      )}

      <QrScannerModal
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onScan={(val) => {
          setScannerOpen(false);
          setQuery(val);
          void doLookup(val);
        }}
      />
    </div>
  );
}
