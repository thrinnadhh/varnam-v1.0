"use client";

import { use, useEffect, useState } from "react";
import { Loader2, Printer, Share2 } from "lucide-react";
import { ReceiptTemplate } from "@/components/receipts/ReceiptTemplate";
import type { PublicReceiptResponse } from "@/types/database";

export default function ReceiptPublicPage({
  params,
}: {
  params: Promise<{ publicToken: string }>;
}) {
  const { publicToken } = use(params);
  const [data, setData] = useState<PublicReceiptResponse | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    fetch(`/api/public/receipts/${encodeURIComponent(publicToken)}`, { cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) return null;
        return (await res.json()) as PublicReceiptResponse;
      })
      .then((d) => {
        if (active) setData(d);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [publicToken]);

  if (loading) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[var(--bg)]">
        <Loader2 className="h-5 w-5 animate-spin text-[var(--accent)]" />
      </main>
    );
  }

  if (!data) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[var(--bg)] p-6 text-center">
        <div className="rounded-3xl border border-[var(--line)] bg-white p-8">
          <h1 className="text-lg font-bold">Receipt not found</h1>
          <p className="mt-1 text-xs text-[var(--muted)]">This receipt link may be invalid.</p>
        </div>
      </main>
    );
  }

  const shareUrl = typeof window !== "undefined" ? window.location.href : "";

  return (
    <main className="min-h-screen bg-[var(--bg)] px-4 py-8">
      <div className="no-print mx-auto mb-4 flex max-w-md justify-end gap-2">
        <button
          type="button"
          onClick={() => window.print()}
          className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--line)] bg-white px-3.5 py-2 text-xs font-semibold"
        >
          <Printer className="h-3.5 w-3.5" /> Print
        </button>
        <a
          href={`https://wa.me/?text=${encodeURIComponent(
            `Receipt ${data.invoice.invoice_number} from ${data.shop.name}: ${shareUrl}`
          )}`}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white"
        >
          <Share2 className="h-3.5 w-3.5" /> WhatsApp
        </a>
      </div>
      <div className="mx-auto max-w-md">
        <ReceiptTemplate data={data} />
      </div>
    </main>
  );
}
