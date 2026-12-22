"use client";

import Link from "next/link";
import { QrCode, Upload } from "lucide-react";

export default function SalesHomePage() {
  return (
    <div className="flex min-h-[72vh] items-center justify-center px-2">
      <div className="grid w-full max-w-2xl gap-5 sm:grid-cols-2">
        <Link
          href="/scan"
          className="group flex min-h-[220px] flex-col items-center justify-center rounded-3xl border border-[#E6DDD0] bg-white p-8 text-center shadow-xs transition hover:-translate-y-0.5 hover:border-[#B45309] hover:shadow-md"
        >
          <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-[#FEF3C7] text-[#B45309] transition group-hover:scale-105">
            <QrCode className="h-8 w-8" />
          </div>
          <h1 className="mt-5 font-serif text-2xl font-semibold text-[#1C1917]">Scan QR</h1>
          <p className="mt-2 text-xs text-[#78716C]">
            Scan a dress hang-tag to view its style group
          </p>
        </Link>

        <Link
          href="/intake"
          className="group flex min-h-[220px] flex-col items-center justify-center rounded-3xl border border-[#E6DDD0] bg-white p-8 text-center shadow-xs transition hover:-translate-y-0.5 hover:border-[#B45309] hover:shadow-md"
        >
          <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-[#F3EDE4] text-[#1C1917] transition group-hover:scale-105">
            <Upload className="h-8 w-8" />
          </div>
          <h1 className="mt-5 font-serif text-2xl font-semibold text-[#1C1917]">Upload Products</h1>
          <p className="mt-2 text-xs text-[#78716C]">
            Add single dress, bulk photos, or import CSV
          </p>
        </Link>
      </div>
    </div>
  );
}
