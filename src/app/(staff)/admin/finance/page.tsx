"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Download, Loader2, ExternalLink, Wallet, Info } from "lucide-react";
import { RouteGuard } from "@/components/rbac/RouteGuard";
import { extractApiError } from "@/lib/api/client";
import { Can } from "@/components/rbac/Can";
import { formatInr } from "@/lib/billing-math";

interface LedgerInvoice {
  id: string;
  invoice_number: string;
  public_token: string;
  receipt_url: string;
  customer_name: string | null;
  grand_total: number;
  discount_pct: number;
  status: string;
  tag_codes: string[];
  created_at: string;
}

interface ReconRow {
  id: string;
  shift_date: string;
  system_cash: number;
  declared_cash: number;
  system_upi: number;
  declared_upi: number;
  system_card: number;
  declared_card: number;
  variance_total: number;
  notes: string | null;
}

function FinanceGstInner() {
  const [tab, setTab] = useState<"ledger" | "shift" | "credit" | "exports">("ledger");
  const [ledger, setLedger] = useState<LedgerInvoice[]>([]);
  const [recons, setRecons] = useState<ReconRow[]>([]);
  const [credit, setCredit] = useState({ total_issued: 0, total_redeemed: 0, active_liability: 0 });
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState("");

  const [shiftDate, setShiftDate] = useState(new Date().toISOString().slice(0, 10));
  const [exportFrom, setExportFrom] = useState(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-01`;
  });
  const [exportTo, setExportTo] = useState(() => new Date().toISOString().slice(0, 10));
  const [dCash, setDCash] = useState("0");
  const [dUpi, setDUpi] = useState("0");
  const [dCard, setDCard] = useState("0");
  const [notes, setNotes] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [lRes, rRes] = await Promise.all([
        fetch(`/api/admin/finance/ledger?q=${encodeURIComponent(q)}`, { cache: "no-store" }),
        fetch("/api/admin/finance/reconciliations", { cache: "no-store" }),
      ]);
      if (lRes.ok) {
        const ld = (await lRes.json()) as { invoices?: typeof ledger };
        setLedger(ld.invoices ?? []);
      } else {
        const body = await lRes.json().catch(() => null);
        setError(extractApiError(body, "Failed to load invoice ledger").message);
      }
      if (rRes.ok) {
        const rd = (await rRes.json()) as {
          reconciliations?: typeof recons;
          store_credit?: typeof credit;
        };
        setRecons(rd.reconciliations ?? []);
        if (rd.store_credit) setCredit(rd.store_credit);
      } else {
        const body = await rRes.json().catch(() => null);
        setError(extractApiError(body, "Failed to load reconciliations").message);
      }
    } catch {
      setError("Network error while loading finance data");
    } finally {
      setLoading(false);
    }
  }, [q]);

  useEffect(() => {
    void load();
  }, [load]);

  async function submitShiftClose(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMsg(null);
    try {
      const res = await fetch("/api/admin/finance/reconciliations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          shift_date: shiftDate,
          declared_cash: Number(dCash || 0),
          declared_upi: Number(dUpi || 0),
          declared_card: Number(dCard || 0),
          notes: notes || undefined,
        }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        setError(extractApiError(body, "Failed to record shift close").message);
        return;
      }
      setMsg("Shift close recorded.");
      setNotes("");
      await load();
    } catch {
      setError("Network error while recording shift close");
    }
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="font-serif text-2xl font-semibold text-[var(--ink)]">Finance &amp; GST</h1>
        <p className="text-xs text-[var(--muted)]">
          Invoice ledger, counter shift reconciliation, store credit liability &amp; CA/Tally exports.
        </p>
      </div>
      {error && (
        <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-medium text-rose-700">
          {error}
        </div>
      )}

      <div className="inline-flex flex-wrap rounded-xl border border-[var(--line)] bg-white p-1">
        {(
          [
            ["ledger", "Invoice Ledger"],
            ["shift", "Shift Close"],
            ["credit", "Store Credit"],
            ["exports", "CA / Tally Exports"],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => setTab(k)}
            className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold ${
              tab === k ? "bg-[var(--ink)] text-white" : "text-[var(--muted)]"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {msg && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-800">
          {msg}
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center gap-2 py-12 text-xs text-[var(--muted)]">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading finance data...
        </div>
      ) : tab === "ledger" ? (
        <div className="space-y-3">
          <input
            type="text"
            placeholder="Search invoice #, customer, or tag code..."
            value={q}
            onChange={(e) => setQ(e.target.value)}
            className="min-h-[42px] w-full max-w-sm rounded-xl border border-[var(--line)] bg-white px-3 text-xs"
          />
          <div className="overflow-x-auto rounded-2xl border border-[var(--line)] bg-white">
            <table className="w-full text-left text-xs">
              <thead className="bg-[var(--bg)] text-[11px] uppercase text-[var(--muted)]">
                <tr>
                  <th className="px-4 py-2.5">Bill #</th>
                  <th className="px-4 py-2.5">Customer</th>
                  <th className="px-4 py-2.5">Tags</th>
                  <th className="px-4 py-2.5">Discount</th>
                  <th className="px-4 py-2.5">Total</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5 text-right">Receipt</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--line)]">
                {ledger.map((inv) => (
                  <tr key={inv.id}>
                    <td className="px-4 py-2.5 font-mono font-bold">{inv.invoice_number}</td>
                    <td className="px-4 py-2.5">{inv.customer_name || "Walk-in"}</td>
                    <td className="px-4 py-2.5 font-mono text-[10px]">{inv.tag_codes.join(", ") || "—"}</td>
                    <td className="px-4 py-2.5 tabular-nums">{inv.discount_pct}%</td>
                    <td className="px-4 py-2.5 tabular-nums font-semibold">{formatInr(inv.grand_total)}</td>
                    <td className="px-4 py-2.5 capitalize">{inv.status.replace("_", " ")}</td>
                    <td className="px-4 py-2.5 text-right">
                      <Link href={inv.receipt_url} target="_blank" className="inline-flex items-center gap-1 text-[var(--accent)] hover:underline">
                        Open <ExternalLink className="h-3 w-3" />
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : tab === "shift" ? (
        <div className="space-y-4">
          <form onSubmit={submitShiftClose} className="grid gap-3 rounded-2xl border border-[var(--line)] bg-white p-4 sm:grid-cols-5">
            <input type="date" value={shiftDate} onChange={(e) => setShiftDate(e.target.value)} className="rounded-xl border border-[var(--line)] px-3 py-2 text-xs" />
            <input type="number" min="0" placeholder="Declared Cash ₹" value={dCash} onChange={(e) => setDCash(e.target.value)} className="rounded-xl border border-[var(--line)] px-3 py-2 text-xs" />
            <input type="number" min="0" placeholder="Declared UPI ₹" value={dUpi} onChange={(e) => setDUpi(e.target.value)} className="rounded-xl border border-[var(--line)] px-3 py-2 text-xs" />
            <input type="number" min="0" placeholder="Declared Card ₹" value={dCard} onChange={(e) => setDCard(e.target.value)} className="rounded-xl border border-[var(--line)] px-3 py-2 text-xs" />
            <button type="submit" className="rounded-xl bg-[var(--ink)] px-4 py-2 text-xs font-semibold text-white">Close Shift</button>
          </form>

          <div className="overflow-x-auto rounded-2xl border border-[var(--line)] bg-white">
            <table className="w-full text-left text-xs">
              <thead className="bg-[var(--bg)] text-[11px] uppercase text-[var(--muted)]">
                <tr>
                  <th className="px-4 py-2.5">Date</th>
                  <th className="px-4 py-2.5">Cash (Decl / Sys)</th>
                  <th className="px-4 py-2.5">UPI (Decl / Sys)</th>
                  <th className="px-4 py-2.5">Card (Decl / Sys)</th>
                  <th className="px-4 py-2.5">Variance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--line)]">
                {recons.map((r) => (
                  <tr key={r.id}>
                    <td className="px-4 py-2.5 font-mono">{r.shift_date}</td>
                    <td className="px-4 py-2.5 tabular-nums">{formatInr(r.declared_cash)} / {formatInr(r.system_cash)}</td>
                    <td className="px-4 py-2.5 tabular-nums">{formatInr(r.declared_upi)} / {formatInr(r.system_upi)}</td>
                    <td className="px-4 py-2.5 tabular-nums">{formatInr(r.declared_card)} / {formatInr(r.system_card)}</td>
                    <td className={`px-4 py-2.5 font-bold tabular-nums ${Number(r.variance_total) !== 0 ? "text-rose-700" : "text-emerald-700"}`}>
                      {formatInr(r.variance_total)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : tab === "credit" ? (
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="rounded-2xl border border-[var(--line)] bg-white p-5">
            <Wallet className="h-5 w-5 text-[var(--accent)]" />
            <p className="mt-2 text-xs text-[var(--muted)]">Total Issued</p>
            <p className="text-2xl font-bold tabular-nums">{formatInr(credit.total_issued)}</p>
          </div>
          <div className="rounded-2xl border border-[var(--line)] bg-white p-5">
            <p className="mt-7 text-xs text-[var(--muted)]">Total Redeemed</p>
            <p className="text-2xl font-bold tabular-nums">{formatInr(credit.total_redeemed)}</p>
          </div>
          <div className="rounded-2xl border border-amber-200 bg-[#FFFBEB] p-5">
            <p className="mt-7 text-xs font-semibold text-amber-900">Active Unredeemed Liability</p>
            <p className="text-2xl font-bold tabular-nums text-amber-950">{formatInr(credit.active_liability)}</p>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {/* GST & CA Exports (GSTR-1) */}
          <div className="rounded-2xl border border-[var(--line)] bg-white p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="font-serif text-lg font-bold text-[var(--ink)]">
                  GST &amp; CA Exports (GSTR-1)
                </h2>
                <p className="text-xs text-[var(--muted)]">
                  Select a month or custom date range to download accountant-ready CSVs.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <label className="flex items-center gap-1.5">
                  <span className="text-[11px] font-semibold text-[var(--muted)]">From</span>
                  <input
                    type="date"
                    value={exportFrom}
                    onChange={(e) => setExportFrom(e.target.value)}
                    className="min-h-[36px] rounded-lg border border-[var(--line)] px-2.5 text-xs"
                  />
                </label>
                <label className="flex items-center gap-1.5">
                  <span className="text-[11px] font-semibold text-[var(--muted)]">To</span>
                  <input
                    type="date"
                    value={exportTo}
                    onChange={(e) => setExportTo(e.target.value)}
                    className="min-h-[36px] rounded-lg border border-[var(--line)] px-2.5 text-xs"
                  />
                </label>
                <button
                  type="button"
                  onClick={() => {
                    const now = new Date();
                    const y = now.getFullYear();
                    const m = now.getMonth();
                    setExportFrom(`${y}-${String(m + 1).padStart(2, "0")}-01`);
                    setExportTo(now.toISOString().slice(0, 10));
                  }}
                  className="min-h-[36px] rounded-lg border border-[var(--line)] bg-[var(--bg)] px-2.5 text-[11px] font-semibold text-[var(--ink)]"
                >
                  This Month
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const now = new Date();
                    const start = new Date(now.getFullYear(), now.getMonth() - 1, 1);
                    const end = new Date(now.getFullYear(), now.getMonth(), 0);
                    setExportFrom(start.toISOString().slice(0, 10));
                    setExportTo(end.toISOString().slice(0, 10));
                  }}
                  className="min-h-[36px] rounded-lg border border-[var(--line)] bg-[var(--bg)] px-2.5 text-[11px] font-semibold text-[var(--ink)]"
                >
                  Last Month
                </button>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <a
                href={`/api/admin/finance/gstr1-export?from=${encodeURIComponent(exportFrom)}&to=${encodeURIComponent(exportTo)}&type=b2cs`}
                className="flex items-center justify-between rounded-xl border border-[var(--line)] bg-[var(--bg)] p-4 transition hover:border-[var(--accent)]"
              >
                <div>
                  <p className="text-xs font-bold text-[var(--ink)]">GSTR-1 B2CS Summary (CSV)</p>
                  <p className="text-[11px] text-[var(--muted)]">Rate &amp; state-wise taxable totals</p>
                </div>
                <Download className="h-4 w-4 shrink-0 text-[var(--accent)]" />
              </a>
              <a
                href={`/api/admin/finance/gstr1-export?from=${encodeURIComponent(exportFrom)}&to=${encodeURIComponent(exportTo)}&type=hsn`}
                className="flex items-center justify-between rounded-xl border border-[var(--line)] bg-[var(--bg)] p-4 transition hover:border-[var(--accent)]"
              >
                <div>
                  <p className="text-xs font-bold text-[var(--ink)]">GSTR-1 HSN-Wise Summary (CSV)</p>
                  <p className="text-[11px] text-[var(--muted)]">HSN qty, taxable value &amp; tax split</p>
                </div>
                <Download className="h-4 w-4 shrink-0 text-[var(--accent)]" />
              </a>
              <a
                href={`/api/admin/finance/gstr1-export?from=${encodeURIComponent(exportFrom)}&to=${encodeURIComponent(exportTo)}&type=invoices`}
                className="flex items-center justify-between rounded-xl border border-[var(--line)] bg-[var(--bg)] p-4 transition hover:border-[var(--accent)]"
              >
                <div>
                  <p className="text-xs font-bold text-[var(--ink)]">Detailed Invoice &amp; Dues Register (CSV)</p>
                  <p className="text-[11px] text-[var(--muted)]">Paid, partial &amp; balance due ledger</p>
                </div>
                <Download className="h-4 w-4 shrink-0 text-[var(--accent)]" />
              </a>
            </div>

            <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-900">
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700" />
              <span>
                <strong>Sep 2025+ Indian Apparel GST Rule:</strong> Unstitched sarees/fabric (Chapters 50–55) attract{" "}
                <strong>5% flat</strong> GST; Stitched garments (Chapters 61–63) attract{" "}
                <strong>5% up to ₹2,500/pc</strong> and <strong>18% above ₹2,500/pc</strong>.
              </span>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <a
              href="/api/admin/finance/exports/gstr1"
              className="flex items-center justify-between rounded-2xl border border-[var(--line)] bg-white p-5 hover:border-[var(--accent)]"
            >
              <div>
                <p className="text-sm font-bold">GSTR-1 Sales CSV (Legacy)</p>
                <p className="text-[11px] text-[var(--muted)]">Taxable, CGST/SGST, totals</p>
              </div>
              <Download className="h-5 w-5 text-[var(--accent)]" />
            </a>
            <a
              href="/api/admin/finance/exports/cash-upi-register"
              className="flex items-center justify-between rounded-2xl border border-[var(--line)] bg-white p-5 hover:border-[var(--accent)]"
            >
              <div>
                <p className="text-sm font-bold">Cash / UPI Register</p>
                <p className="text-[11px] text-[var(--muted)]">Daily payment split CSV</p>
              </div>
              <Download className="h-5 w-5 text-[var(--accent)]" />
            </a>
            <Can perform="pricing:view_cost">
              <a
                href="/api/admin/finance/exports/margins"
                className="flex items-center justify-between rounded-2xl border border-[#B45309]/40 bg-[#FFFDF7] p-5 hover:border-[#B45309]"
              >
                <div>
                  <p className="text-sm font-bold text-[#78350F]">Margins CSV (Owner)</p>
                  <p className="text-[11px] text-[#78716C]">Itemized profit &amp; margin %</p>
                </div>
                <Download className="h-5 w-5 text-[#B45309]" />
              </a>
            </Can>
          </div>
        </div>
      )}
    </div>
  );
}

export default function AdminFinancePage() {
  return (
    <RouteGuard requiredPermission={["reports:shift_close", "reports:branch_kpi"]}>
      <FinanceGstInner />
    </RouteGuard>
  );
}
