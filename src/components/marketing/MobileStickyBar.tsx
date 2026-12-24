"use client";

import Link from "next/link";
import { MessageCircle } from "lucide-react";
import { buildWhatsAppUrl, DEFAULT_DEMO_WA_MESSAGE } from "@/lib/marketing/config";

export function MobileStickyBar() {
  return (
    <div className="fixed inset-x-0 bottom-0 z-30 border-t border-sand-border bg-warm-sand/95 px-4 py-2.5 backdrop-blur-md md:hidden">
      <div className="flex items-center gap-2.5">
        <Link
          href="/register"
          className="flex flex-1 items-center justify-center rounded-lg bg-indigo px-4 py-2.5 text-sm font-semibold text-warm-sand shadow-sm"
        >
          Start Trial
        </Link>
        <a
          href={buildWhatsAppUrl(DEFAULT_DEMO_WA_MESSAGE)}
          target="_blank"
          rel="noopener noreferrer"
          className="flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-silk-emerald/30 bg-emerald-soft px-4 py-2.5 text-sm font-semibold text-silk-emerald"
        >
          <MessageCircle className="h-4 w-4" />
          WhatsApp
        </a>
      </div>
    </div>
  );
}
