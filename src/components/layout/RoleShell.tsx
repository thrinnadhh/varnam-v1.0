"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  LayoutDashboard,
  Layers,
  QrCode,
  FileText,
  Settings,
  Users,
  PlusCircle,
  ReceiptIndianRupee,
  AlertTriangle,
  PanelLeftClose,
  PanelLeftOpen,
  LogOut,
  ShieldAlert,
  FolderLock,
  Truck,
  Menu,
  X,
  Lock,
  Fingerprint,
} from "lucide-react";
import { useAppLock } from "@/components/auth/AppLockProvider";
import { can, canAccessRoute, getLandingRouteForRole } from "@/lib/permissions";
import { hasPermission } from "@/lib/rbac/permissions";
import { useStaffSession } from "@/hooks/useStaffSession";
import { createClient } from "@/lib/supabase/client";
import { formatRoleLabel } from "@/lib/status-tokens";
import { BranchSwitcher } from "@/components/layout/BranchSwitcher";
import { SalesShell } from "@/components/sales/SalesShell";
import { IdleLockGuard } from "@/components/theme/IdleLockGuard";
import { FeedbackButton } from "@/components/feedback/FeedbackModal";
import { OwnerNoticePopup } from "@/components/admin/OwnerNoticePopup";
import { cn } from "@/lib/utils";

const ADMIN_LINKS = [
  { href: "/admin", label: "Overview", icon: LayoutDashboard, perm: "view_admin_overview" as const },
  { href: "/admin/graph", label: "Style Graph", icon: Layers, perm: "view_group_graph" as const },
  { href: "/admin/inventory", label: "Inventory & Scans", icon: PlusCircle, perm: "view_admin_overview" as const },
  { href: "/admin/approvals", label: "Approvals", icon: ShieldAlert, perm: "manage_floor_staff" as const },
  { href: "/admin/coupons", label: "Coupons", icon: ReceiptIndianRupee, perm: "manage_floor_staff" as const },
  { href: "/admin/qr-studio", label: "QR Sticker Studio", icon: QrCode, perm: "view_qr_pool" as const },
  { href: "/admin/finance", label: "Finance & GST", icon: FileText, perm: "view_invoices" as const },
  { href: "/admin/purchases", label: "Purchases & Suppliers", icon: Truck, perm: "view_admin_overview" as const },
  { href: "/admin/staff", label: "Staff & Audit", icon: Users, perm: "manage_floor_staff" as const },
  { href: "/admin/staff?tab=audit-logs", label: "Audit Logs", icon: FileText, perm: "manage_floor_staff" as const },
  { href: "/admin/vault", label: "Vault", icon: FolderLock, perm: "manage_floor_staff" as const },
  { href: "/admin/settings", label: "Settings", icon: Settings, perm: "manage_settings" as const },
];

export function RoleShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { user, role, loading } = useStaffSession();
  const { lockEnabled, lockNow, clearLockStateForSignOut } = useAppLock();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [pendingCount, setPendingCount] = useState(0);
  const [activeTab, setActiveTab] = useState<string | null>(null);

  useEffect(() => {
    setMobileMenuOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMobileMenuOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mobileMenuOpen]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    setActiveTab(new URLSearchParams(window.location.search).get("tab"));
  }, [pathname]);

  useEffect(() => {
    if (!role || !hasPermission(role, "billing:unclip_tag")) {
      setPendingCount(0);
      return;
    }
    fetch("/api/qr/pool?status=pending_unclip", { cache: "no-store" })
      .then(async (r) => (r.ok ? ((await r.json()) as { counts?: { pending_unclip?: number } }) : null))
      .then((d) => {
        if (d?.counts?.pending_unclip != null) setPendingCount(d.counts.pending_unclip);
      })
      .catch(() => {});
  }, [pathname, role]);

  if (loading) {
    return <div className="min-h-screen bg-[var(--bg)]" />;
  }

  if (!role || !user) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--bg)] p-6">
        <div className="max-w-sm rounded-3xl border border-[var(--line)] bg-white p-7 text-center shadow-sm">
          <ShieldAlert className="mx-auto h-10 w-10 text-[var(--accent)]" />
          <h1 className="mt-3 text-lg font-bold">Staff Sign-In Required</h1>
          <p className="mt-1 text-xs text-[var(--muted)]">
            This screen is restricted to authenticated boutique staff.
          </p>
          <Link
            href="/login"
            className="mt-5 inline-flex min-h-[48px] items-center justify-center rounded-xl bg-[var(--accent)] px-6 text-sm font-semibold text-white"
          >
            Go to Staff Login
          </Link>
        </div>
      </div>
    );
  }

  const isAdminLayout = role === "owner" || role === "admin";
  const canSwitchBranch = hasPermission(role, "branch:switch_all");
  const allowed = canAccessRoute(role, pathname);
  if (role === "salesperson" && allowed) {
    return <SalesShell>{children}</SalesShell>;
  }

  const bottomTabs = [
    { href: "/scan", label: "Scan", icon: QrCode, show: true },
    { href: "/intake", label: "Intake", icon: PlusCircle, show: hasPermission(role, "inventory:intake") },
    { href: "/billing", label: "Bill", icon: ReceiptIndianRupee, show: hasPermission(role, "billing:checkout") },
    { href: "/admin/finance", label: "Returns", icon: FileText, show: role === "billing_manager" },
    { href: "/admin/graph", label: "Graph", icon: Layers, show: hasPermission(role, "inventory:graph_view") },
  ].filter((t) => t.show);

  const filteredAdminLinks = ADMIN_LINKS.filter((l) => {
    if (!can(role, l.perm)) return false;
    if (l.href === "/admin/approvals" && role === "admin" && user.canApprovePrices === false) {
      return false;
    }
    return true;
  });

  const isLinkActive = (href: string) =>
    href === "/admin"
      ? pathname === "/admin"
      : href === "/admin/staff?tab=audit-logs"
      ? pathname === "/admin/staff" && activeTab === "audit-logs"
      : href === "/admin/staff"
      ? pathname.startsWith("/admin/staff") && activeTab !== "audit-logs"
      : pathname.startsWith(href);

  return (
    <div className="flex min-h-[100dvh] bg-[var(--bg-canvas,#FAF8F5)] text-[var(--primary-text,#0B1B3D)]">
      <IdleLockGuard />
      <OwnerNoticePopup enabled={isAdminLayout} />
      {isAdminLayout && mobileMenuOpen && (
        <div
          className="no-print fixed inset-0 z-50 flex lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Navigation menu"
        >
          <button
            type="button"
            aria-label="Close navigation menu"
            onClick={() => setMobileMenuOpen(false)}
            className="absolute inset-0 bg-black/45 backdrop-blur-xs"
          />
          <aside className="relative z-10 flex h-[100dvh] w-[min(84vw,300px)] flex-col bg-[var(--bg-sidebar,#0B1B3D)] text-[var(--sidebar-text,#E2E8F0)] shadow-2xl">
            <div className="flex h-14 shrink-0 items-center justify-between border-b border-white/10 px-4">
              <Link
                href="/admin"
                onClick={() => setMobileMenuOpen(false)}
                className="flex min-h-[44px] items-center gap-2 font-bold text-[var(--sidebar-active,#D97706)]"
              >
                <QrCode className="h-5 w-5" />
                <span className="text-[var(--sidebar-text,#E2E8F0)]">Varnam</span>
              </Link>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Close menu"
                className="inline-flex h-11 w-11 items-center justify-center rounded-xl text-[var(--sidebar-text,#E2E8F0)]/80 hover:bg-white/10"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex items-center justify-between gap-2 border-b border-white/10 px-4 py-2.5 text-xs">
              <span className="truncate font-mono font-semibold text-white/90">{user.shopCode}</span>
              <span className="shrink-0 rounded-full bg-[var(--sidebar-active,#D97706)]/25 px-2.5 py-0.5 text-[11px] font-bold text-amber-200">
                {formatRoleLabel(role)}
              </span>
            </div>

            <nav className="flex-1 overflow-y-auto space-y-1 p-3">
              {filteredAdminLinks.map((item) => {
                const active = isLinkActive(item.href);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setMobileMenuOpen(false)}
                    className={cn(
                      "flex min-h-[44px] items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium transition",
                      active
                        ? "bg-[var(--sidebar-active,#D97706)] text-white shadow-sm"
                        : "text-[var(--sidebar-text,#E2E8F0)]/85 hover:bg-white/10"
                    )}
                  >
                    <item.icon className="h-4 w-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </Link>
                );
              })}

              <div className="mt-5 border-t border-white/10 pt-3 space-y-1">
                <p className="px-3 text-[10px] font-bold uppercase tracking-wider text-[var(--sidebar-text,#E2E8F0)]/55">
                  Floor Tools
                </p>
                <Link
                  href="/scan"
                  onClick={() => setMobileMenuOpen(false)}
                  className="flex min-h-[44px] items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium text-[var(--sidebar-text,#E2E8F0)]/85 hover:bg-white/10"
                >
                  <QrCode className="h-4 w-4 shrink-0" /> Floor Scanner
                </Link>
                <Link
                  href="/intake"
                  onClick={() => setMobileMenuOpen(false)}
                  className="flex min-h-[44px] items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium text-[var(--sidebar-text,#E2E8F0)]/85 hover:bg-white/10"
                >
                  <PlusCircle className="h-4 w-4 shrink-0" /> Rapid Intake
                </Link>
                <Link
                  href="/billing"
                  onClick={() => setMobileMenuOpen(false)}
                  className="flex min-h-[44px] items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium text-[var(--sidebar-text,#E2E8F0)]/85 hover:bg-white/10"
                >
                  <ReceiptIndianRupee className="h-4 w-4 shrink-0" /> Counter Billing
                </Link>
                <Link
                  href="/security"
                  onClick={() => setMobileMenuOpen(false)}
                  className="flex min-h-[44px] items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium text-[var(--sidebar-text,#E2E8F0)]/85 hover:bg-white/10"
                >
                  <Fingerprint className="h-4 w-4 shrink-0" /> Screen Lock &amp; Passkeys
                </Link>
              </div>
            </nav>

            <div className="safe-pb border-t border-white/10 p-3">
              <button
                type="button"
                onClick={async () => {
                  setMobileMenuOpen(false);
                  clearLockStateForSignOut();
                  await createClient().auth.signOut().catch(() => {});
                  router.push("/login");
                }}
                className="flex min-h-[44px] w-full items-center gap-2.5 rounded-xl px-3 py-2 text-sm font-medium text-[var(--sidebar-text,#E2E8F0)]/85 hover:bg-white/10 hover:text-rose-200"
              >
                <LogOut className="h-4 w-4 shrink-0" />
                Sign Out
              </button>
            </div>
          </aside>
        </div>
      )}

      {isAdminLayout && (
        <aside
          className={cn(
            "no-print hidden lg:flex lg:flex-col shrink-0 border-r border-white/10 bg-[var(--bg-sidebar,#0B1B3D)] text-[var(--sidebar-text,#E2E8F0)] transition-all",
            collapsed ? "w-18" : "w-60"
          )}
        >
          <div className="flex items-center justify-between border-b border-white/10 px-4 py-4">
            {!collapsed && (
              <Link href="/admin" className="flex items-center gap-2 font-bold text-[var(--sidebar-active,#D97706)]">
                <QrCode className="h-5 w-5" />
                <span className="text-[var(--sidebar-text,#E2E8F0)]">Varnam</span>
              </Link>
            )}
            <button
              type="button"
              onClick={() => setCollapsed((v) => !v)}
              aria-label="Toggle sidebar"
              className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-[var(--sidebar-text,#E2E8F0)]/70 hover:bg-white/10 hover:text-[var(--sidebar-text,#E2E8F0)]"
            >
              {collapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
            </button>
          </div>

          <nav className="flex-1 space-y-1 p-3">
            {filteredAdminLinks.map((item) => {
              const active = isLinkActive(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={cn(
                    "flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm font-medium transition",
                    active
                      ? "bg-[var(--sidebar-active,#D97706)] text-white shadow-sm"
                      : "text-[var(--sidebar-text,#E2E8F0)]/80 hover:bg-white/10 hover:text-[var(--sidebar-text,#E2E8F0)]"
                  )}
                >
                  <item.icon className="h-4 w-4 shrink-0" />
                  {!collapsed && <span>{item.label}</span>}
                </Link>
              );
            })}

            {!collapsed && (
              <div className="mt-6 border-t border-white/10 pt-4 space-y-1">
                <p className="px-3 text-[10px] font-bold uppercase tracking-wider text-[var(--sidebar-text,#E2E8F0)]/55">
                  Floor Tools
                </p>
                <Link href="/scan" className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-[var(--sidebar-text,#E2E8F0)]/80 hover:bg-white/10 hover:text-[var(--sidebar-text,#E2E8F0)]">
                  <QrCode className="h-4 w-4" /> Floor Scanner
                </Link>
                <Link href="/intake" className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-[var(--sidebar-text,#E2E8F0)]/80 hover:bg-white/10 hover:text-[var(--sidebar-text,#E2E8F0)]">
                  <PlusCircle className="h-4 w-4" /> Rapid Intake
                </Link>
                <Link href="/billing" className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-[var(--sidebar-text,#E2E8F0)]/80 hover:bg-white/10 hover:text-[var(--sidebar-text,#E2E8F0)]">
                  <ReceiptIndianRupee className="h-4 w-4" /> Counter Billing
                </Link>
                <Link href="/security" className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-[var(--sidebar-text,#E2E8F0)]/80 hover:bg-white/10 hover:text-[var(--sidebar-text,#E2E8F0)]">
                  <Fingerprint className="h-4 w-4" /> Screen Lock
                </Link>
              </div>
            )}
          </nav>

          <div className="border-t border-white/10 p-3">
            <button
              type="button"
              onClick={async () => {
                clearLockStateForSignOut();
                await createClient().auth.signOut().catch(() => {});
                router.push("/login");
              }}
              className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-[var(--sidebar-text,#E2E8F0)]/80 hover:bg-white/10 hover:text-rose-200"
            >
              <LogOut className="h-4 w-4 shrink-0" />
              {!collapsed && "Sign Out"}
            </button>
          </div>
        </aside>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="no-print sticky top-0 z-30 flex h-14 items-center justify-between gap-2 border-b border-[var(--card-border,#E6DDD0)] bg-[var(--card-bg,#FFFFFF)]/95 px-2.5 backdrop-blur sm:px-4 lg:px-6">
          <div className="flex min-w-0 items-center gap-1.5 sm:gap-2.5">
            {isAdminLayout && (
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                aria-label="Open navigation menu"
                className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-[var(--primary-text,#0B1B3D)] hover:bg-black/5 lg:hidden"
              >
                <Menu className="h-5 w-5" />
              </button>
            )}
            <Link
              href={getLandingRouteForRole(role)}
              aria-label="Varnam home"
              className="inline-flex h-10 w-10 shrink-0 items-center justify-center gap-1.5 rounded-xl font-bold text-[var(--accent-action,#D97706)] lg:hidden"
            >
              <QrCode className="h-5 w-5" />
            </Link>
            {canSwitchBranch ? (
              <div className="min-w-0 max-w-[140px] sm:max-w-[220px]">
                <BranchSwitcher />
              </div>
            ) : (
              <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-[var(--card-border,#E6DDD0)] bg-[var(--bg-canvas,#FAF8F5)] px-2.5 py-1 text-xs font-mono font-semibold text-[var(--primary-text,#0B1B3D)]">
                {user.shopCode}
              </span>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            {lockEnabled && (
              <button
                type="button"
                onClick={lockNow}
                aria-label="Lock app now"
                title="Lock app now"
                className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--card-border,#E6DDD0)] bg-[var(--bg-canvas,#FAF8F5)] text-[var(--primary-text,#0B1B3D)] hover:bg-neutral-100"
              >
                <Lock className="h-4 w-4" />
              </button>
            )}
            <Link
              href="/security"
              aria-label="Screen Lock & Passkeys"
              title="Screen Lock & Passkeys"
              className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--card-border,#E6DDD0)] bg-[var(--bg-canvas,#FAF8F5)] text-[var(--primary-text,#0B1B3D)] hover:bg-neutral-100"
            >
              <Fingerprint className="h-4 w-4" />
            </Link>
            <FeedbackButton />
            {pendingCount > 0 && (
              <Link
                href={isAdminLayout ? "/admin/qr-studio" : "/billing"}
                className="inline-flex min-h-[36px] shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-amber-300 bg-amber-50 px-2.5 py-1 text-[11px] font-bold text-amber-900 tabular-nums"
              >
                <AlertTriangle className="h-3 w-3 shrink-0 text-amber-600" />
                <span className="tabular-nums">{pendingCount}</span>
                <span className="hidden sm:inline">Unclip</span>
              </Link>
            )}
            <span className="max-w-[100px] truncate rounded-full bg-[var(--accent-action,#D97706)]/12 px-2.5 py-1 text-[11px] font-bold text-[var(--accent-action,#D97706)] sm:max-w-none">
              {formatRoleLabel(role)}
            </span>
          </div>
        </header>

        <main className="mx-auto w-full max-w-7xl flex-1 px-3 py-4 pb-28 sm:px-4 sm:py-5 lg:px-6 lg:pb-10">
          {allowed ? (
            children
          ) : (
            <div className="mx-auto mt-10 max-w-md rounded-3xl border border-rose-200 bg-[var(--card-bg,#FFFFFF)] p-7 text-center shadow-sm">
              <ShieldAlert className="mx-auto h-10 w-10 text-rose-600" />
              <h1 className="mt-3 text-lg font-bold text-[var(--primary-text,#0B1B3D)]">Access Restricted</h1>
              <p className="mt-1 text-xs text-[var(--muted)]">
                Your role (<strong>{formatRoleLabel(role)}</strong>) cannot access{" "}
                <code className="rounded bg-neutral-100 px-1 py-0.5">{pathname}</code>.
              </p>
              <Link
                href={getLandingRouteForRole(role)}
                className="mt-5 inline-flex min-h-[48px] items-center justify-center rounded-xl bg-[var(--accent-action,#D97706)] px-6 text-sm font-semibold text-white"
              >
                Go to Your Home Screen
              </Link>
            </div>
          )}
        </main>

        <nav className={cn("no-print safe-pb fixed bottom-0 left-0 right-0 z-40 border-t border-[var(--card-border,#E6DDD0)] bg-[var(--card-bg,#FFFFFF)]/95 backdrop-blur", isAdminLayout ? "lg:hidden" : "md:hidden")}>
          <div className="grid px-1.5 py-1" style={{ gridTemplateColumns: `repeat(${Math.max(1, bottomTabs.length)}, minmax(0, 1fr))` }}>
            {bottomTabs.map((t) => {
              const active = pathname === t.href || (t.href !== "/scan" && pathname.startsWith(t.href));
              return (
                <Link
                  key={t.href}
                  href={t.href}
                  className={cn(
                    "flex min-h-[48px] flex-col items-center justify-center gap-0.5 rounded-xl text-[11px] font-semibold whitespace-nowrap",
                    active ? "text-[var(--accent-action,#D97706)]" : "text-[var(--muted)]"
                  )}
                >
                  <t.icon className="h-5 w-5 shrink-0" />
                  {t.label}
                </Link>
              );
            })}
          </div>
        </nav>
      </div>
    </div>
  );
}
