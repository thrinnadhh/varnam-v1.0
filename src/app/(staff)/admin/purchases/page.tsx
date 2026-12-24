"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  Building2,
  Loader2,
  Plus,
  ReceiptIndianRupee,
  Truck,
  Wallet,
  X,
} from "lucide-react";
import { RouteGuard } from "@/components/rbac/RouteGuard";
import { extractApiError } from "@/lib/api/client";
import { formatInr } from "@/lib/billing-math";

interface SupplierRow {
  id: string;
  name: string;
  contact_person: string | null;
  phone: string | null;
  gstin: string | null;
  city: string | null;
  notes: string | null;
  is_active: boolean;
  total_billed: number;
  total_paid: number;
  total_payable: number;
}

interface PurchaseBillRow {
  id: string;
  supplier_id: string;
  supplier_name?: string;
  bill_number: string;
  bill_date: string;
  due_date: string | null;
  subtotal: number;
  tax_amount: number;
  grand_total: number;
  amount_paid: number;
  balance_due: number;
  payment_status: "paid" | "partial" | "unpaid";
  notes: string | null;
}

interface PurchaseSummary {
  total_billed: number;
  total_payable: number;
  overdue_count: number;
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function isOverdue(bill: PurchaseBillRow): boolean {
  if (bill.payment_status === "paid" || bill.balance_due <= 0 || !bill.due_date) return false;
  return bill.due_date < todayIso();
}

function AdminPurchasesInner() {
  const [tab, setTab] = useState<"bills" | "suppliers">("bills");
  const [suppliers, setSuppliers] = useState<SupplierRow[]>([]);
  const [bills, setBills] = useState<PurchaseBillRow[]>([]);
  const [summary, setSummary] = useState<PurchaseSummary>({
    total_billed: 0,
    total_payable: 0,
    overdue_count: 0,
  });

  const [filterSupplier, setFilterSupplier] = useState("");
  const [filterStatus, setFilterStatus] = useState<"all" | "unpaid" | "partial" | "paid">("all");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  // Add/Edit Supplier Modal
  const [supplierModalOpen, setSupplierModalOpen] = useState(false);
  const [editingSupplier, setEditingSupplier] = useState<SupplierRow | null>(null);
  const [sName, setSName] = useState("");
  const [sContact, setSContact] = useState("");
  const [sPhone, setSPhone] = useState("");
  const [sGstin, setSGstin] = useState("");
  const [sCity, setSCity] = useState("");
  const [sNotes, setSNotes] = useState("");
  const [savingSupplier, setSavingSupplier] = useState(false);

  // Record Purchase Bill Modal
  const [billModalOpen, setBillModalOpen] = useState(false);
  const [bSupplierId, setBSupplierId] = useState("");
  const [bNumber, setBNumber] = useState("");
  const [bDate, setBDate] = useState(todayIso());
  const [bDueDate, setBDueDate] = useState("");
  const [bSubtotal, setBSubtotal] = useState("");
  const [bTax, setBTax] = useState("0");
  const [bInitialPaid, setBInitialPaid] = useState("0");
  const [bInitialMethod, setBInitialMethod] = useState<"cash" | "upi" | "bank_transfer" | "cheque">("bank_transfer");
  const [bInitialRef, setBInitialRef] = useState("");
  const [bNotes, setBNotes] = useState("");
  const [savingBill, setSavingBill] = useState(false);

  // Pay Supplier Modal
  const [payBill, setPayBill] = useState<PurchaseBillRow | null>(null);
  const [pAmount, setPAmount] = useState("");
  const [pMethod, setPMethod] = useState<"cash" | "upi" | "bank_transfer" | "cheque">("bank_transfer");
  const [pRef, setPRef] = useState("");
  const [pNote, setPNote] = useState("");
  const [savingPay, setSavingPay] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (filterSupplier) qs.set("supplierId", filterSupplier);
      if (filterStatus !== "all") qs.set("status", filterStatus);

      const [supRes, billRes] = await Promise.all([
        fetch("/api/admin/suppliers", { cache: "no-store" }),
        fetch(`/api/admin/purchases?${qs.toString()}`, { cache: "no-store" }),
      ]);

      if (!supRes.ok) {
        const body = await supRes.json().catch(() => null);
        setError(extractApiError(body, "Failed to load suppliers").message);
      } else {
        const sd = (await supRes.json()) as { suppliers?: SupplierRow[] };
        setSuppliers(sd.suppliers ?? []);
      }

      if (!billRes.ok) {
        const body = await billRes.json().catch(() => null);
        setError(extractApiError(body, "Failed to load purchase bills").message);
      } else {
        const bd = (await billRes.json()) as {
          bills?: PurchaseBillRow[];
          summary?: Partial<PurchaseSummary>;
          total_billed?: number;
          total_payable?: number;
          overdue_count?: number;
        };
        setBills(bd.bills ?? []);
        setSummary({
          total_billed: Number(bd.summary?.total_billed ?? bd.total_billed ?? 0),
          total_payable: Number(bd.summary?.total_payable ?? bd.total_payable ?? 0),
          overdue_count: Number(bd.summary?.overdue_count ?? bd.overdue_count ?? 0),
        });
      }
    } catch {
      setError("Network error while loading purchases & suppliers");
    } finally {
      setLoading(false);
    }
  }, [filterSupplier, filterStatus]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  function openNewSupplier() {
    setEditingSupplier(null);
    setSName("");
    setSContact("");
    setSPhone("");
    setSGstin("");
    setSCity("");
    setSNotes("");
    setSupplierModalOpen(true);
  }

  function openEditSupplier(sup: SupplierRow) {
    setEditingSupplier(sup);
    setSName(sup.name);
    setSContact(sup.contact_person ?? "");
    setSPhone(sup.phone ?? "");
    setSGstin(sup.gstin ?? "");
    setSCity(sup.city ?? "");
    setSNotes(sup.notes ?? "");
    setSupplierModalOpen(true);
  }

  async function saveSupplier(e: React.FormEvent) {
    e.preventDefault();
    if (!sName.trim()) return;
    setSavingSupplier(true);
    setError(null);
    setMsg(null);
    try {
      const payload = {
        ...(editingSupplier ? { id: editingSupplier.id } : {}),
        name: sName.trim(),
        contact_person: sContact.trim() || null,
        phone: sPhone.trim() || null,
        gstin: sGstin.trim().toUpperCase() || null,
        city: sCity.trim() || null,
        notes: sNotes.trim() || null,
      };
      const res = await fetch("/api/admin/suppliers", {
        method: editingSupplier ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        setError(extractApiError(body, "Failed to save supplier").message);
        return;
      }
      setSupplierModalOpen(false);
      setMsg(editingSupplier ? "Supplier updated." : "Supplier added.");
      await loadAll();
    } catch {
      setError("Network error while saving supplier");
    } finally {
      setSavingSupplier(false);
    }
  }

  async function savePurchaseBill(e: React.FormEvent) {
    e.preventDefault();
    const sub = Number(bSubtotal || 0);
    const tax = Number(bTax || 0);
    const grand = Math.round((sub + tax) * 100) / 100;
    const paid = Number(bInitialPaid || 0);
    if (!bSupplierId || !bNumber.trim() || grand <= 0) {
      setError("Select a supplier, enter bill number, and enter a positive amount.");
      return;
    }
    setSavingBill(true);
    setError(null);
    setMsg(null);
    try {
      const res = await fetch("/api/admin/purchases", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          supplier_id: bSupplierId,
          bill_number: bNumber.trim(),
          bill_date: bDate,
          due_date: bDueDate || null,
          subtotal: sub,
          tax_amount: tax,
          grand_total: grand,
          initial_paid: paid,
          initial_method: paid > 0 ? bInitialMethod : null,
          initial_ref: paid > 0 ? bInitialRef.trim() || null : null,
          notes: bNotes.trim() || null,
        }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        setError(extractApiError(body, "Failed to record purchase bill").message);
        return;
      }
      setBillModalOpen(false);
      setBNumber("");
      setBSubtotal("");
      setBTax("0");
      setBInitialPaid("0");
      setBInitialRef("");
      setBNotes("");
      setMsg("Purchase bill recorded.");
      await loadAll();
    } catch {
      setError("Network error while recording purchase bill");
    } finally {
      setSavingBill(false);
    }
  }

  async function submitPaymentOut(e: React.FormEvent) {
    e.preventDefault();
    if (!payBill) return;
    const amt = Number(pAmount || 0);
    if (!Number.isFinite(amt) || amt <= 0) {
      setError("Enter a valid payment amount.");
      return;
    }
    setSavingPay(true);
    setError(null);
    setMsg(null);
    try {
      const res = await fetch(`/api/admin/purchases/${payBill.id}/pay`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          amount: amt,
          method: pMethod,
          reference_no: pRef.trim() || null,
          note: pNote.trim() || null,
        }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        setError(extractApiError(body, "Failed to record supplier payment").message);
        return;
      }
      setPayBill(null);
      setPAmount("");
      setPRef("");
      setPNote("");
      setMsg(`Recorded Payment Out of ${formatInr(amt)} for ${payBill.bill_number}.`);
      await loadAll();
    } catch {
      setError("Network error while recording payment");
    } finally {
      setSavingPay(false);
    }
  }

  const supplierNameMap = new Map(suppliers.map((s) => [s.id, s.name]));

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-serif text-2xl font-semibold text-[var(--ink)]">
            Purchases &amp; Suppliers
          </h1>
          <p className="text-xs text-[var(--muted)]">
            Track weaver/vendor bills, running payables, and Payment Out history. (Owner &amp; Admin only)
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={openNewSupplier}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[var(--line)] bg-white px-3.5 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--bg)]"
          >
            <Building2 className="h-4 w-4 text-[var(--accent)]" /> Add Supplier
          </button>
          <button
            type="button"
            onClick={() => {
              setBSupplierId(suppliers[0]?.id ?? "");
              setBDate(todayIso());
              setBillModalOpen(true);
            }}
            disabled={suppliers.length === 0}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[var(--ink)] px-4 text-xs font-semibold text-white disabled:opacity-50"
          >
            <Plus className="h-4 w-4 text-amber-300" /> Record Purchase Bill
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-2xl border border-[var(--line)] bg-white p-4">
          <div className="flex items-center gap-2 text-xs text-[var(--muted)]">
            <ReceiptIndianRupee className="h-4 w-4 text-[var(--accent)]" />
            Total Purchases
          </div>
          <p className="mt-1.5 text-2xl font-bold tabular-nums text-[var(--ink)]">
            {formatInr(summary.total_billed)}
          </p>
        </div>
        <div className="rounded-2xl border border-amber-200 bg-[#FFFBEB] p-4">
          <div className="flex items-center gap-2 text-xs font-semibold text-amber-900">
            <Wallet className="h-4 w-4 text-amber-700" />
            Total Payable to Suppliers
          </div>
          <p className="mt-1.5 text-2xl font-bold tabular-nums text-amber-950">
            {formatInr(summary.total_payable)}
          </p>
        </div>
        <div className="rounded-2xl border border-rose-200 bg-rose-50/70 p-4">
          <div className="flex items-center gap-2 text-xs font-semibold text-rose-800">
            <AlertTriangle className="h-4 w-4 text-rose-600" />
            Overdue Supplier Bills
          </div>
          <p className="mt-1.5 text-2xl font-bold tabular-nums text-rose-900">
            {summary.overdue_count}
          </p>
        </div>
      </div>

      {error && (
        <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-medium text-rose-700">
          {error}
        </div>
      )}
      {msg && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-800">
          {msg}
        </div>
      )}

      {/* Tabs */}
      <div className="inline-flex rounded-xl border border-[var(--line)] bg-white p-1">
        <button
          type="button"
          onClick={() => setTab("bills")}
          className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold ${
            tab === "bills" ? "bg-[var(--ink)] text-white" : "text-[var(--muted)]"
          }`}
        >
          <Truck className="h-3.5 w-3.5" /> Purchase Bills ({bills.length})
        </button>
        <button
          type="button"
          onClick={() => setTab("suppliers")}
          className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold ${
            tab === "suppliers" ? "bg-[var(--ink)] text-white" : "text-[var(--muted)]"
          }`}
        >
          <Building2 className="h-3.5 w-3.5" /> Suppliers ({suppliers.length})
        </button>
      </div>

      {loading ? (
        <div className="flex items-center justify-center gap-2 py-12 text-xs text-[var(--muted)]">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading purchases &amp; suppliers...
        </div>
      ) : tab === "bills" ? (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2">
            <select
              value={filterSupplier}
              onChange={(e) => setFilterSupplier(e.target.value)}
              className="min-h-[38px] rounded-xl border border-[var(--line)] bg-white px-3 text-xs"
            >
              <option value="">All Suppliers</option>
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
            <select
              value={filterStatus}
              onChange={(e) => setFilterStatus(e.target.value as typeof filterStatus)}
              className="min-h-[38px] rounded-xl border border-[var(--line)] bg-white px-3 text-xs"
            >
              <option value="all">All Statuses</option>
              <option value="unpaid">Unpaid</option>
              <option value="partial">Partial</option>
              <option value="paid">Paid</option>
            </select>
          </div>

          {/* Mobile Purchase Bills Cards */}
          <div className="space-y-2.5 md:hidden">
            {bills.length === 0 ? (
              <div className="rounded-2xl border border-[var(--line)] bg-white px-4 py-10 text-center text-xs text-[var(--muted)]">
                No purchase bills found.
              </div>
            ) : (
              bills.map((bill) => {
                const overdue = isOverdue(bill);
                return (
                  <div key={bill.id} className="space-y-3 rounded-2xl border border-[var(--line)] bg-white p-4 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate font-mono text-sm font-bold text-[var(--ink)]">{bill.bill_number}</p>
                        <p className="truncate text-xs font-medium text-[var(--muted)]">
                          {bill.supplier_name || supplierNameMap.get(bill.supplier_id) || "—"}
                        </p>
                      </div>
                      <span
                        className={`shrink-0 rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase ${
                          bill.payment_status === "paid"
                            ? "bg-emerald-100 text-emerald-800"
                            : bill.payment_status === "partial"
                            ? "bg-amber-100 text-amber-900"
                            : "bg-rose-100 text-rose-800"
                        }`}
                      >
                        {bill.payment_status}
                      </span>
                    </div>

                    <div className="grid grid-cols-3 gap-2 rounded-xl bg-[var(--bg)] p-2.5 tabular-nums">
                      <div>
                        <p className="text-[10px] text-[var(--muted)]">Total</p>
                        <p className="whitespace-nowrap font-semibold">{formatInr(bill.grand_total)}</p>
                      </div>
                      <div>
                        <p className="text-[10px] text-[var(--muted)]">Paid</p>
                        <p className="whitespace-nowrap font-semibold text-emerald-700">{formatInr(bill.amount_paid)}</p>
                      </div>
                      <div>
                        <p className="text-[10px] text-[var(--muted)]">Balance</p>
                        <p className="whitespace-nowrap font-bold text-amber-900">{formatInr(bill.balance_due)}</p>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--muted)]">
                      <span>Bill: {bill.bill_date}</span>
                      {bill.due_date && (
                        <span className={overdue ? "font-bold text-rose-700" : ""}>
                          Due {bill.due_date}{overdue ? " · OVERDUE" : ""}
                        </span>
                      )}
                    </div>

                    {bill.balance_due > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setPayBill(bill);
                          setPAmount(String(bill.balance_due));
                          setPRef("");
                          setPNote("");
                        }}
                        className="flex min-h-[44px] w-full items-center justify-center rounded-xl bg-[var(--ink)] text-xs font-bold text-white"
                      >
                        Pay Supplier · {formatInr(bill.balance_due)}
                      </button>
                    )}
                  </div>
                );
              })
            )}
          </div>

          <div className="hidden overflow-x-auto rounded-2xl border border-[var(--line)] bg-white md:block">
            <table className="w-full text-left text-xs">
              <thead className="bg-[var(--bg)] text-[11px] uppercase text-[var(--muted)]">
                <tr>
                  <th className="px-4 py-2.5">Bill #</th>
                  <th className="px-4 py-2.5">Supplier</th>
                  <th className="px-4 py-2.5">Bill / Due Date</th>
                  <th className="px-4 py-2.5">Total</th>
                  <th className="px-4 py-2.5">Paid</th>
                  <th className="px-4 py-2.5">Balance</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--line)]">
                {bills.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-10 text-center text-[var(--muted)]">
                      No purchase bills found.
                    </td>
                  </tr>
                ) : (
                  bills.map((bill) => {
                    const overdue = isOverdue(bill);
                    return (
                      <tr key={bill.id}>
                        <td className="px-4 py-2.5 font-mono font-bold">{bill.bill_number}</td>
                        <td className="px-4 py-2.5 font-medium">
                          {bill.supplier_name || supplierNameMap.get(bill.supplier_id) || "—"}
                        </td>
                        <td className="px-4 py-2.5 tabular-nums text-[11px]">
                          <div>{bill.bill_date}</div>
                          {bill.due_date && (
                            <div className={overdue ? "font-bold text-rose-700" : "text-[var(--muted)]"}>
                              Due {bill.due_date}
                              {overdue ? " · OVERDUE" : ""}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-2.5 tabular-nums font-semibold">
                          {formatInr(bill.grand_total)}
                        </td>
                        <td className="px-4 py-2.5 tabular-nums text-emerald-700">
                          {formatInr(bill.amount_paid)}
                        </td>
                        <td className="px-4 py-2.5 tabular-nums font-bold text-amber-900">
                          {formatInr(bill.balance_due)}
                        </td>
                        <td className="px-4 py-2.5">
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                              bill.payment_status === "paid"
                                ? "bg-emerald-100 text-emerald-800"
                                : bill.payment_status === "partial"
                                ? "bg-amber-100 text-amber-900"
                                : "bg-rose-100 text-rose-800"
                            }`}
                          >
                            {bill.payment_status}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          {bill.balance_due > 0 ? (
                            <button
                              type="button"
                              onClick={() => {
                                setPayBill(bill);
                                setPAmount(String(bill.balance_due));
                                setPRef("");
                                setPNote("");
                              }}
                              className="rounded-lg bg-[var(--ink)] px-3 py-1 text-[11px] font-semibold text-white"
                            >
                              Pay Supplier
                            </button>
                          ) : (
                            <span className="text-[11px] text-[var(--muted)]">Settled</span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <>
          {/* Mobile Suppliers Cards */}
          <div className="space-y-2.5 md:hidden">
            {suppliers.length === 0 ? (
              <div className="rounded-2xl border border-[var(--line)] bg-white px-4 py-10 text-center text-xs text-[var(--muted)]">
                No suppliers yet. Click <strong>Add Supplier</strong> to get started.
              </div>
            ) : (
              suppliers.map((sup) => (
                <div key={sup.id} className="space-y-3 rounded-2xl border border-[var(--line)] bg-white p-4 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-bold text-[var(--ink)]">{sup.name}</p>
                      <p className="text-[11px] text-[var(--muted)]">
                        {[sup.city, sup.contact_person].filter(Boolean).join(" · ") || "—"}
                      </p>
                      {sup.phone && <p className="font-mono text-[11px] text-[var(--muted)]">{sup.phone}</p>}
                    </div>
                    <button
                      type="button"
                      onClick={() => openEditSupplier(sup)}
                      className="inline-flex min-h-[40px] shrink-0 items-center rounded-xl border border-[var(--line)] px-3.5 text-xs font-semibold hover:bg-[var(--bg)]"
                    >
                      Edit
                    </button>
                  </div>
                  <div className="grid grid-cols-3 gap-2 rounded-xl bg-[var(--bg)] p-2.5 tabular-nums">
                    <div>
                      <p className="text-[10px] text-[var(--muted)]">Billed</p>
                      <p className="whitespace-nowrap font-semibold">{formatInr(sup.total_billed ?? 0)}</p>
                    </div>
                    <div>
                      <p className="text-[10px] text-[var(--muted)]">Paid</p>
                      <p className="whitespace-nowrap font-semibold text-emerald-700">{formatInr(sup.total_paid ?? 0)}</p>
                    </div>
                    <div>
                      <p className="text-[10px] text-[var(--muted)]">Payable</p>
                      <p className="whitespace-nowrap font-bold text-amber-900">{formatInr(sup.total_payable ?? 0)}</p>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="hidden overflow-x-auto rounded-2xl border border-[var(--line)] bg-white md:block">
          <table className="w-full text-left text-xs">
            <thead className="bg-[var(--bg)] text-[11px] uppercase text-[var(--muted)]">
              <tr>
                <th className="px-4 py-2.5">Supplier</th>
                <th className="px-4 py-2.5">Contact</th>
                <th className="px-4 py-2.5">GSTIN</th>
                <th className="px-4 py-2.5">Total Billed</th>
                <th className="px-4 py-2.5">Paid</th>
                <th className="px-4 py-2.5">Payable</th>
                <th className="px-4 py-2.5 text-right">Edit</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--line)]">
              {suppliers.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-[var(--muted)]">
                    No suppliers yet. Click <strong>Add Supplier</strong> to get started.
                  </td>
                </tr>
              ) : (
                suppliers.map((sup) => (
                  <tr key={sup.id}>
                    <td className="px-4 py-2.5">
                      <p className="font-bold text-[var(--ink)]">{sup.name}</p>
                      {sup.city && <p className="text-[11px] text-[var(--muted)]">{sup.city}</p>}
                    </td>
                    <td className="px-4 py-2.5 text-[11px]">
                      <div>{sup.contact_person || "—"}</div>
                      {sup.phone && <div className="font-mono text-[var(--muted)]">{sup.phone}</div>}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[11px]">{sup.gstin || "—"}</td>
                    <td className="px-4 py-2.5 tabular-nums">{formatInr(sup.total_billed ?? 0)}</td>
                    <td className="px-4 py-2.5 tabular-nums text-emerald-700">{formatInr(sup.total_paid ?? 0)}</td>
                    <td className="px-4 py-2.5 tabular-nums font-bold text-amber-900">
                      {formatInr(sup.total_payable ?? 0)}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => openEditSupplier(sup)}
                        className="rounded-lg border border-[var(--line)] px-2.5 py-1 text-[11px] font-semibold hover:bg-[var(--bg)]"
                      >
                        Edit
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        </>
      )}

      {/* Supplier Add/Edit Modal */}
      {supplierModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-3 sm:p-4 backdrop-blur-xs">
          <form
            onSubmit={saveSupplier}
            className="flex max-h-[90dvh] w-full max-w-md flex-col overflow-hidden rounded-3xl border border-[var(--line)] bg-white text-xs shadow-2xl"
          >
            <div className="flex shrink-0 items-center justify-between border-b border-[var(--line)] px-5 py-3.5">
              <h2 className="font-serif text-lg font-bold">
                {editingSupplier ? "Edit Supplier" : "Add Supplier"}
              </h2>
              <button type="button" aria-label="Close supplier modal" onClick={() => setSupplierModalOpen(false)} className="inline-flex h-11 w-11 items-center justify-center rounded-xl hover:bg-neutral-100">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto space-y-3 px-5 py-4">
              <input required value={sName} onChange={(e) => setSName(e.target.value)} placeholder="Supplier / Weaver Name *" className="min-h-[44px] w-full rounded-xl border border-[var(--line)] px-3" />
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <input value={sContact} onChange={(e) => setSContact(e.target.value)} placeholder="Contact Person" className="min-h-[44px] rounded-xl border border-[var(--line)] px-3" />
                <input value={sPhone} onChange={(e) => setSPhone(e.target.value)} placeholder="Phone" className="min-h-[44px] rounded-xl border border-[var(--line)] px-3" />
                <input value={sGstin} onChange={(e) => setSGstin(e.target.value.toUpperCase())} placeholder="GSTIN" className="min-h-[44px] rounded-xl border border-[var(--line)] px-3 font-mono" />
                <input value={sCity} onChange={(e) => setSCity(e.target.value)} placeholder="City (e.g. Kanchipuram)" className="min-h-[44px] rounded-xl border border-[var(--line)] px-3" />
              </div>
              <textarea rows={2} value={sNotes} onChange={(e) => setSNotes(e.target.value)} placeholder="Notes (payment terms, loom details...)" className="w-full rounded-xl border border-[var(--line)] p-3" />
            </div>
            <div className="safe-pb shrink-0 border-t border-[var(--line)] px-5 py-3">
              <button type="submit" disabled={savingSupplier} className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[var(--ink)] font-bold text-white disabled:opacity-60">
                {savingSupplier && <Loader2 className="h-4 w-4 animate-spin" />}
                {editingSupplier ? "Save Changes" : "Create Supplier"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Record Purchase Bill Modal */}
      {billModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-3 sm:p-4 backdrop-blur-xs">
          <form
            onSubmit={savePurchaseBill}
            className="flex max-h-[90dvh] w-full max-w-md flex-col overflow-hidden rounded-3xl border border-[var(--line)] bg-white text-xs shadow-2xl"
          >
            <div className="flex shrink-0 items-center justify-between border-b border-[var(--line)] px-5 py-3.5">
              <h2 className="font-serif text-lg font-bold">Record Purchase Bill</h2>
              <button type="button" aria-label="Close purchase bill modal" onClick={() => setBillModalOpen(false)} className="inline-flex h-11 w-11 items-center justify-center rounded-xl hover:bg-neutral-100">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto space-y-3 px-5 py-4">
              <select required value={bSupplierId} onChange={(e) => setBSupplierId(e.target.value)} className="min-h-[44px] w-full rounded-xl border border-[var(--line)] bg-white px-3">
                <option value="">Select Supplier *</option>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <input required value={bNumber} onChange={(e) => setBNumber(e.target.value)} placeholder="Bill / Invoice # *" className="min-h-[44px] rounded-xl border border-[var(--line)] px-3 font-mono" />
                <input required type="date" value={bDate} onChange={(e) => setBDate(e.target.value)} className="min-h-[44px] rounded-xl border border-[var(--line)] px-3" />
                <input type="number" min="0" step="0.01" required value={bSubtotal} onChange={(e) => setBSubtotal(e.target.value)} placeholder="Subtotal ₹ *" className="min-h-[44px] rounded-xl border border-[var(--line)] px-3" />
                <input type="number" min="0" step="0.01" value={bTax} onChange={(e) => setBTax(e.target.value)} placeholder="GST Tax ₹" className="min-h-[44px] rounded-xl border border-[var(--line)] px-3" />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1">
                  <span className="text-[11px] font-semibold text-[var(--muted)]">Due Date</span>
                  <input type="date" value={bDueDate} onChange={(e) => setBDueDate(e.target.value)} className="min-h-[44px] w-full rounded-xl border border-[var(--line)] px-3" />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] font-semibold text-[var(--muted)]">Paid Now (₹)</span>
                  <input type="number" min="0" step="0.01" value={bInitialPaid} onChange={(e) => setBInitialPaid(e.target.value)} className="min-h-[44px] w-full rounded-xl border border-[var(--line)] px-3" />
                </label>
              </div>
              {Number(bInitialPaid || 0) > 0 && (
                <div className="grid grid-cols-2 gap-2">
                  <select value={bInitialMethod} onChange={(e) => setBInitialMethod(e.target.value as typeof bInitialMethod)} className="min-h-[44px] rounded-xl border border-[var(--line)] bg-white px-2.5">
                    <option value="bank_transfer">Bank Transfer</option>
                    <option value="upi">UPI</option>
                    <option value="cash">Cash</option>
                    <option value="cheque">Cheque</option>
                  </select>
                  <input value={bInitialRef} onChange={(e) => setBInitialRef(e.target.value)} placeholder="Ref / UTR #" className="min-h-[44px] rounded-xl border border-[var(--line)] px-3 font-mono" />
                </div>
              )}
              <textarea rows={2} value={bNotes} onChange={(e) => setBNotes(e.target.value)} placeholder="Notes (optional)" className="w-full rounded-xl border border-[var(--line)] p-3" />
            </div>
            <div className="safe-pb shrink-0 border-t border-[var(--line)] px-5 py-3">
              <button type="submit" disabled={savingBill} className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[var(--ink)] font-bold text-white disabled:opacity-60">
                {savingBill && <Loader2 className="h-4 w-4 animate-spin" />}
                Save Purchase Bill · {formatInr(Number(bSubtotal || 0) + Number(bTax || 0))}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Pay Supplier (Payment Out) Modal */}
      {payBill && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-3 sm:p-4 backdrop-blur-xs">
          <form
            onSubmit={submitPaymentOut}
            className="flex max-h-[90dvh] w-full max-w-sm flex-col overflow-hidden rounded-3xl border border-[var(--line)] bg-white text-xs shadow-2xl"
          >
            <div className="flex shrink-0 items-center justify-between border-b border-[var(--line)] px-5 py-3.5">
              <div>
                <h2 className="font-serif text-lg font-bold">Pay Supplier (Payment Out)</h2>
                <p className="text-[11px] text-[var(--muted)] tabular-nums">
                  {payBill.bill_number} · Balance: {formatInr(payBill.balance_due)}
                </p>
              </div>
              <button type="button" aria-label="Close pay supplier modal" onClick={() => setPayBill(null)} className="inline-flex h-11 w-11 items-center justify-center rounded-xl hover:bg-neutral-100">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto space-y-3 px-5 py-4">
              <input type="number" min="0.01" max={payBill.balance_due + 0.01} step="0.01" required value={pAmount} onChange={(e) => setPAmount(e.target.value)} placeholder="Amount ₹" className="min-h-[44px] w-full rounded-xl border border-[var(--line)] px-3 font-mono font-bold" />
              <select value={pMethod} onChange={(e) => setPMethod(e.target.value as typeof pMethod)} className="min-h-[44px] w-full rounded-xl border border-[var(--line)] bg-white px-3">
                <option value="bank_transfer">Bank Transfer</option>
                <option value="upi">UPI</option>
                <option value="cash">Cash</option>
                <option value="cheque">Cheque</option>
              </select>
              <input value={pRef} onChange={(e) => setPRef(e.target.value)} placeholder="Reference / UTR / Cheque #" className="min-h-[44px] w-full rounded-xl border border-[var(--line)] px-3 font-mono" />
              <input value={pNote} onChange={(e) => setPNote(e.target.value)} placeholder="Note (optional)" className="min-h-[44px] w-full rounded-xl border border-[var(--line)] px-3" />
            </div>
            <div className="safe-pb shrink-0 border-t border-[var(--line)] px-5 py-3">
              <button type="submit" disabled={savingPay} className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-700 font-bold text-white disabled:opacity-60">
                {savingPay && <Loader2 className="h-4 w-4 animate-spin" />}
                Record Payment Out
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

export default function AdminPurchasesPage() {
  return (
    <RouteGuard requiredPermission="reports:branch_kpi">
      <AdminPurchasesInner />
    </RouteGuard>
  );
}
