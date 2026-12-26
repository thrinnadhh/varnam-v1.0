"use client";

import { use, useEffect, useState } from "react";
import Link from "next/link";
import { Loader2, Lock, Share2, ArrowLeft } from "lucide-react";
import { formatInr } from "@/lib/billing-math";
import type { PublicVariantResponse } from "@/types/database";

export default function VariantPublicPage({
  params,
}: {
  params: Promise<{ variantId: string }>;
}) {
  const { variantId } = use(params);
  const [data, setData] = useState<PublicVariantResponse | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    fetch(`/api/public/variants/${encodeURIComponent(variantId)}`, { cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) return null;
        return (await res.json()) as PublicVariantResponse;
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
  }, [variantId]);

  if (loading) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[var(--bg)]">
        <Loader2 className="h-5 w-5 animate-spin text-[var(--accent)]" />
      </main>
    );
  }

  if (!data) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center bg-[var(--bg)] p-6 text-center">
        <h1 className="text-lg font-bold">Design not found</h1>
        <Link href="/shop/VRN" className="mt-4 text-sm font-semibold text-[var(--accent)] underline">
          Browse Shop Catalog
        </Link>
      </main>
    );
  }

  if (data.state === "private_tag") {
    const isOtherShop = data.viewer_state === "other_shop";
    return (
      <main className="flex min-h-screen items-center justify-center bg-[var(--bg)] p-6 text-center">
        <div className="w-full max-w-sm rounded-3xl border border-[var(--line)] bg-white p-8 shadow-sm">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-50 text-[#B45309]">
            <Lock className="h-6 w-6" />
          </div>
          <p className="font-mono text-[11px] font-semibold uppercase tracking-wide text-[#B45309]">
            {data.shop?.name || "Private Showroom"}
          </p>
          <h1 className="mt-1 font-serif text-xl font-bold text-[var(--ink)]">
            {isOtherShop
              ? "This tag belongs to another showroom"
              : "This garment tag is restricted to showroom staff"}
          </h1>
          <div className="mt-5">
            <Link
              href={isOtherShop ? "/sales" : `/login?next=${encodeURIComponent(`/v/${variantId}`)}`}
              className="inline-flex min-h-[44px] w-full items-center justify-center rounded-xl bg-[#B45309] px-4 text-xs font-bold text-white"
            >
              {isOtherShop ? "Back to My Dashboard" : "Staff Sign In"}
            </Link>
          </div>
        </div>
      </main>
    );
  }

  if (!data.group || !data.variant) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center bg-[var(--bg)] p-6 text-center">
        <h1 className="text-lg font-bold">Design not found</h1>
      </main>
    );
  }

  const shareUrl = typeof window !== "undefined" ? window.location.href : "";

  return (
    <main className="mx-auto min-h-screen max-w-lg bg-[var(--bg)] pb-12">
      <div className="relative aspect-[3/4] w-full bg-[#F3EDE4]">
        {data.variant.image_urls[0] && (
          <img
            src={data.variant.image_urls[0]}
            alt={data.variant.color_label}
            className="h-full w-full object-cover"
          />
        )}
        <Link
          href={`/shop/${data.shop.shop_code}`}
          className="absolute left-4 top-4 inline-flex h-10 w-10 items-center justify-center rounded-full bg-white/90 text-[var(--ink)] shadow-sm backdrop-blur"
        >
          <ArrowLeft className="h-4 w-4" />
        </Link>
      </div>

      <div className="space-y-4 p-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="font-mono text-[11px] font-semibold uppercase tracking-wide text-[#B45309]">
              {data.group.group_code} · {data.group.title}
            </p>
            <h1 className="font-serif text-2xl font-semibold text-[var(--ink)]">
              {data.variant.color_label}
            </h1>
            {data.variant.fabric_note && (
              <p className="mt-0.5 text-xs text-[var(--muted)]">{data.variant.fabric_note}</p>
            )}
          </div>
          {data.variant.retail_price !== null && !data.price_hidden ? (
            <p className="text-xl font-bold tabular-nums text-[var(--ink)]">
              {formatInr(data.variant.retail_price)}
            </p>
          ) : (
            <span className="shrink-0 rounded-full border border-amber-300 bg-amber-50 px-3 py-1 text-[11px] font-bold text-amber-900">
              Ask Staff for Price
            </span>
          )}
        </div>

        <div className="flex flex-wrap gap-2">
          {data.variant.sizes.map((s) => (
            <span
              key={s.size_code}
              className={`rounded-full border px-3.5 py-1.5 text-xs font-semibold tabular-nums ${
                s.available_count > 0
                  ? "border-emerald-300 bg-emerald-50 text-emerald-800"
                  : "size-out-diagonal border-slate-200 bg-slate-100 text-slate-400"
              }`}
            >
              {s.size_code} · {s.available_count > 0 ? `${s.available_count} left` : "Out"}
            </span>
          ))}
        </div>

        <a
          href={`https://wa.me/?text=${encodeURIComponent(
            `${data.group.title} — ${data.variant.color_label}\n${shareUrl}`
          )}`}
          target="_blank"
          rel="noreferrer"
          className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl bg-[#1C1917] text-sm font-semibold text-white"
        >
          <Share2 className="h-4 w-4" />
          Share on WhatsApp
        </a>

        {data.sibling_variants.length > 0 && (
          <div className="pt-4">
            <h2 className="mb-3 text-xs font-bold uppercase tracking-wide text-[var(--muted)]">
              More Colors in This Style
            </h2>
            <div className="grid grid-cols-2 gap-3">
              {data.sibling_variants.map((sib) => (
                <Link
                  key={sib.id}
                  href={`/v/${sib.id}`}
                  className="overflow-hidden rounded-2xl border border-[var(--line)] bg-white"
                >
                  <div className="aspect-[3/4] bg-[#F3EDE4]">
                    {sib.image_urls[0] && (
                      <img src={sib.image_urls[0]} alt={sib.color_label} className="h-full w-full object-cover" />
                    )}
                  </div>
                  <div className="p-2.5">
                    <p className="truncate text-xs font-semibold">{sib.color_label}</p>
                    {sib.retail_price !== null && (
                      <p className="text-xs font-bold tabular-nums">{formatInr(sib.retail_price)}</p>
                    )}
                  </div>
                </Link>
              ))}
            </div>
          </div>
        )}
      </div>
    </main>
  );
}
