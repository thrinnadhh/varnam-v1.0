"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  LayoutDashboard,
  Store,
  Package,
  TicketPercent,
  MessageSquarePlus,
  Bell,
  Activity,
  LogOut,
  ShieldCheck,
} from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";

const NAV_ITEMS = [
  { href: "/super-admin", label: "Overview", icon: LayoutDashboard },
  { href: "/super-admin/tenants", label: "Boutiques", icon: Store },
  { href: "/super-admin/plans", label: "Packages & Quotas", icon: Package },
  { href: "/super-admin/coupons", label: "Coupons", icon: TicketPercent },
  { href: "/super-admin/feedback", label: "Feedback & Support", icon: MessageSquarePlus },
  { href: "/super-admin/notices", label: "Notices & Reminders", icon: Bell },
  { href: "/super-admin/health", label: "R2 & Health", icon: Activity },
];

export function SuperAdminShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();

  return (
    <div className="flex min-h-screen bg-[#FAF8F5] text-[#0B1B3D]">
      {/* Heritage Silk Indigo Sidebar */}
      <aside className="hidden w-64 shrink-0 flex-col bg-[#0B1B3D] text-[#E2E8F0] lg:flex">
        <div className="border-b border-white/10 px-5 py-5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#D97706] text-white">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div>
              <p className="font-serif text-lg font-bold leading-none text-white">Varnam</p>
              <p className="mt-0.5 font-mono text-[10px] uppercase tracking-widest text-amber-300">
                Super Admin
              </p>
            </div>
          </div>
        </div>

        <nav className="flex-1 space-y-1 p-3">
          {NAV_ITEMS.map((item) => {
            const active =
              item.href === "/super-admin"
                ? pathname === "/super-admin"
                : pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  "flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium transition",
                  active
                    ? "bg-[#D97706] text-white shadow-sm"
                    : "text-[#E2E8F0]/80 hover:bg-white/10 hover:text-white"
                )}
              >
                <item.icon className="h-4 w-4 shrink-0" />
                {item.label}
              </Link>
            );
          })}
        </nav>

        <div className="border-t border-white/10 p-3">
          <button
            type="button"
            onClick={async () => {
              await createClient().auth.signOut().catch(() => {});
              router.push("/login");
            }}
            className="flex w-full items-center gap-2.5 rounded-xl px-3.5 py-2.5 text-xs font-semibold text-[#E2E8F0]/80 hover:bg-white/10 hover:text-amber-200"
          >
            <LogOut className="h-4 w-4" />
            Sign Out
          </button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Bar (with mobile horizontal nav) */}
        <header className="sticky top-0 z-30 border-b border-[#E6DDD0] bg-white/95 backdrop-blur">
          <div className="flex h-14 items-center justify-between px-4 lg:px-6">
            <div>
              <span className="font-mono text-xs font-bold uppercase tracking-widest text-[#0B1B3D]">
                Platform Control Plane
              </span>
              <span className="ml-2 hidden rounded-full bg-[#FEF3C7] px-2 py-0.5 text-[10px] font-bold text-[#B45309] sm:inline-flex">
                Isolated · platform_admins
              </span>
            </div>
            <div className="flex items-center gap-3">
              <Link
                href="/admin"
                className="text-xs font-semibold text-[#0B1B3D] hover:underline"
              >
                My Shop Console
              </Link>
              <Link
                href="/login"
                className="text-xs font-semibold text-[#78716C] hover:text-[#0B1B3D]"
              >
                Switch Account
              </Link>
            </div>
          </div>
          <nav className="flex gap-1 overflow-x-auto px-3 pb-2 lg:hidden">
            {NAV_ITEMS.map((item) => {
              const active =
                item.href === "/super-admin"
                  ? pathname === "/super-admin"
                  : pathname.startsWith(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={cn(
                    "whitespace-nowrap rounded-lg px-2.5 py-1.5 text-[11px] font-semibold",
                    active ? "bg-[#D97706] text-white" : "bg-[#FAF8F5] text-[#0B1B3D]"
                  )}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>
        </header>

        <main className="mx-auto w-full max-w-7xl flex-1 p-4 lg:p-6">{children}</main>
      </div>
    </div>
  );
}
