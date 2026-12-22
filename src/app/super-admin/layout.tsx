import type { ReactNode } from "react";

export default function SuperAdminLayout({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen bg-[#FAF7F2] text-[#1C1917]">
      <header className="border-b border-[#E6DDD0] bg-[#1C1917] px-6 py-3.5 text-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between">
          <div>
            <span className="font-mono text-xs font-bold uppercase tracking-widest text-amber-300">
              Platform Super Admin
            </span>
            <p className="text-[11px] text-neutral-300">
              Isolated tenant governance &amp; infrastructure console
            </p>
          </div>
          <a href="/login" className="text-xs font-semibold text-neutral-300 hover:text-white">
            Switch Account
          </a>
        </div>
      </header>
      <main className="mx-auto max-w-6xl p-6">{children}</main>
    </div>
  );
}
