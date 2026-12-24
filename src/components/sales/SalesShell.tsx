"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Menu,
  X,
  Home,
  LayoutGrid,
  QrCode,
  Upload,
  LogOut,
  Lock,
  Unlock,
  User,
} from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { useAppLock } from "@/components/auth/AppLockProvider";
import { useStaffSession } from "@/hooks/useStaffSession";
import { apiFetch, ApiError } from "@/lib/api/client";
import { useToast } from "@/components/layout/ToastProvider";

export function SalesShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { user } = useStaffSession();
  const { pushToast } = useToast();

  const { lockEnabled, lockNow, clearLockStateForSignOut } = useAppLock();
  const [menuOpen, setMenuOpen] = useState(false);
  const [customerLocked, setCustomerLocked] = useState(false);
  const [pinModalOpen, setPinModalOpen] = useState(false);
  const [pin, setPin] = useState("");
  const [pinErr, setPinErr] = useState<string | null>(null);

  async function handleUnlock() {
    setPinErr(null);
    try {
      await apiFetch("/api/staff/verify-pin", {
        method: "POST",
        body: JSON.stringify({ pin }),
      });
      setCustomerLocked(false);
      setPinModalOpen(false);
      setPin("");
      pushToast("Staff tools unlocked");
    } catch (err) {
      setPinErr(err instanceof ApiError ? err.message : "Incorrect PIN");
    }
  }

  function handleLockToggle() {
    if (!customerLocked) {
      setCustomerLocked(true);
      setMenuOpen(false);
      if (
        pathname === "/sales" ||
        pathname.startsWith("/intake") ||
        pathname.startsWith("/sales/profile") ||
        pathname.startsWith("/scan")
      ) {
        router.push("/sales/products?handover=true");
      }
      pushToast("Locked for Customer Handover");
    } else {
      setPinModalOpen(true);
    }
  }

  const navItems = [
    { href: "/sales", label: "Home", icon: Home, show: !customerLocked },
    {
      href: customerLocked ? "/sales/products?handover=true" : "/sales/products",
      label: "All Products",
      icon: LayoutGrid,
      show: true,
    },
    { href: "/scan", label: "Scan QR", icon: QrCode, show: true },
    { href: "/intake", label: "Upload Products", icon: Upload, show: !customerLocked },
    { href: "/sales/profile", label: "My Profile", icon: User, show: !customerLocked },
  ].filter((n) => n.show);

  return (
    <div className="min-h-screen bg-[#FAF7F2] text-[#1C1917]">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-[#E6DDD0] bg-[#FAF7F2]/95 px-4 backdrop-blur">
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => setMenuOpen(true)}
            aria-label="Open menu"
            className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-[#E6DDD0] bg-white text-[#1C1917]"
          >
            <Menu className="h-5 w-5" />
          </button>
          <span className="rounded-full border border-[#E6DDD0] bg-white px-3 py-1 font-mono text-xs font-semibold">
            {user?.shopCode || "VRN"}
            <span className="ml-1 font-sans font-medium text-[#78716C]">
              · {user?.shopName || "Main Branch"}
            </span>
          </span>
        </div>

        <button
          type="button"
          onClick={handleLockToggle}
          className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition ${
            customerLocked
              ? "bg-amber-100 text-amber-900 border border-amber-300"
              : "bg-white text-[#1C1917] border border-[#E6DDD0]"
          }`}
        >
          {customerLocked ? (
            <>
              <Lock className="h-3.5 w-3.5" /> Customer Mode
            </>
          ) : (
            <>
              <Unlock className="h-3.5 w-3.5" /> Lock for Customer
            </>
          )}
        </button>
      </header>

      {/* Collapsible Left Sidebar Drawer */}
      {menuOpen && (
        <div className="fixed inset-0 z-50 flex">
          <div className="fixed inset-0 bg-black/40 backdrop-blur-xs" onClick={() => setMenuOpen(false)} />
          <aside className="relative z-10 flex h-[100dvh] w-[min(84vw,288px)] flex-col bg-white p-5 shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#E6DDD0] pb-4">
              <div>
                <p className="font-serif text-xl font-semibold text-[#1C1917]">Varnam</p>
                <p className="text-[11px] text-[#78716C]">
                  {customerLocked ? "Customer Browsing" : "Sales Floor Workspace"}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setMenuOpen(false)}
                aria-label="Close navigation menu"
                className="inline-flex h-11 w-11 items-center justify-center rounded-full hover:bg-[#F3EDE4]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <nav className="mt-4 flex-1 overflow-y-auto space-y-1.5">
              {navItems.map((item) => {
                const baseHref = item.href.split("?")[0];
                const active = pathname === baseHref;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setMenuOpen(false)}
                    className={`flex min-h-[46px] items-center gap-3 rounded-xl px-3.5 text-sm font-medium transition ${
                      active
                        ? "bg-[#FEF3C7]/70 text-[#B45309]"
                        : "text-[#1C1917] hover:bg-[#F3EDE4]"
                    }`}
                  >
                    <item.icon className="h-4 w-4" />
                    {item.label}
                  </Link>
                );
              })}
            </nav>

            {!customerLocked && (
              <div className="safe-pb space-y-1.5 border-t border-[#E6DDD0] pt-4">
                <Link
                  href="/security"
                  onClick={() => setMenuOpen(false)}
                  className="flex min-h-[44px] w-full items-center gap-3 rounded-xl px-3.5 text-sm font-medium text-[#1C1917] hover:bg-[#F3EDE4]"
                >
                  <Lock className="h-4 w-4" />
                  Screen Lock &amp; Passkeys
                </Link>
                {lockEnabled && (
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      lockNow();
                    }}
                    className="flex min-h-[44px] w-full items-center gap-3 rounded-xl px-3.5 text-sm font-medium text-amber-900 hover:bg-amber-50"
                  >
                    <Lock className="h-4 w-4" />
                    Lock App Now
                  </button>
                )}
                <button
                  type="button"
                  onClick={async () => {
                    clearLockStateForSignOut();
                    await createClient().auth.signOut().catch(() => {});
                    router.push("/login");
                  }}
                  className="flex min-h-[44px] w-full items-center gap-3 rounded-xl px-3.5 text-sm font-medium text-rose-700 hover:bg-rose-50"
                >
                  <LogOut className="h-4 w-4" />
                  Sign Out
                </button>
              </div>
            )}
          </aside>
        </div>
      )}

      {/* Main Content */}
      <main className="mx-auto max-w-6xl px-4 py-6">{children}</main>

      {/* PIN Unlock Modal */}
      {pinModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-xs rounded-3xl bg-white p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold">Enter 4-Digit Staff PIN</h2>
              <button type="button" onClick={() => setPinModalOpen(false)}>
                <X className="h-4 w-4" />
              </button>
            </div>
            {pinErr && <p className="rounded-xl bg-rose-50 px-3 py-2 text-xs text-rose-700">{pinErr}</p>}
            <input
              type="password"
              inputMode="numeric"
              maxLength={4}
              value={pin}
              onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
              placeholder="••••"
              className="min-h-[48px] w-full rounded-xl border border-[#E6DDD0] text-center font-mono text-xl tracking-[0.5em]"
            />
            <button
              type="button"
              disabled={pin.length !== 4}
              onClick={() => void handleUnlock()}
              className="flex min-h-[46px] w-full items-center justify-center rounded-xl bg-[#1C1917] text-xs font-bold text-white disabled:opacity-50"
            >
              Unlock Staff Mode
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
