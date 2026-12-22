"use client";

import { use, useEffect, useState } from "react";
import Link from "next/link";
import { Loader2, Store } from "lucide-react";
import { formatInr } from "@/lib/billing-math";
import type { PublicGroupInfo, PublicShopInfo, PublicVariantCard } from "@/types/database";

interface ShopCatalogPayload {
  shop: PublicShopInfo;
  groups: Array<PublicGroupInfo & { available_count: number; variants: PublicVariantCard[] }>;
}

export default function ShopCatalogPage({
  params,
}: {
  params: Promise<{ shopCode: string }>;
}) {
  const { shopCode } = use(params);
  const [data, setData] = useState<ShopCatalogPayload | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    fetch(`/api/public/shops/${encodeURIComponent(shopCode)}`, { cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) return null;
        return (await res.json()) as ShopCatalogPayload;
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
  }, [shopCode]);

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
          <Store className="mx-auto h-8 w-8 text-[var(--muted)]" />
          <h1 className="mt-2 text-lg font-bold">Shop not found</h1>
        </div>
      </main>
    );
  }

  return (
    <main className="mx-auto min-h-screen max-w-5xl bg-[var(--bg)] px-4 py-8">
      <header className="mb-8 border-b border-[var(--line)] pb-5">
        <p className="font-mono text-xs font-bold uppercase tracking-widest text-[#B45309]">
          {data.shop.shop_code}
        </p>
        <h1 className="font-serif text-3xl font-semibold text-[var(--ink)]">{data.shop.name}</h1>
        {data.shop.address && <p className="mt-1 text-xs text-[var(--muted)]">{data.shop.address}</p>}
      </header>

      {data.groups.length === 0 ? (
        <div className="rounded-3xl border border-dashed border-[var(--line)] bg-white p-12 text-center">
          <p className="font-serif text-xl text-[var(--ink)]">New collection arriving soon</p>
          <p className="mt-1 text-xs text-[var(--muted)]">
            No available styles are published yet for {data.shop.name}.
          </p>
        </div>
      ) : (
        <div className="space-y-10">
          {data.groups.map((grp) => (
            <section key={grp.id}>
              <div className="mb-3 flex items-baseline justify-between">
                <div>
                  <span className="font-mono text-[10px] font-bold text-[#B45309]">{grp.group_code}</span>
                  <h2 className="font-serif text-xl font-semibold">{grp.title}</h2>
                </div>
                <span className="text-xs font-medium text-emerald-700">{grp.available_count} available</span>
              </div>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
                {grp.variants.map((v) => (
                  <Link
                    key={v.id}
                    href={`/v/${v.id}`}
                    className="overflow-hidden rounded-2xl border border-[var(--line)] bg-white transition hover:border-[#B45309]"
                  >
                    <div className="aspect-[3/4] bg-[#F3EDE4]">
                      {v.image_urls[0] && (
                        <img
                          src={v.image_urls[0]}
                          alt={v.color_label}
                          className="h-full w-full object-cover"
                        />
                      )}
                    </div>
                    <div className="p-2.5">
                      <p className="truncate text-xs font-semibold">{v.color_label}</p>
                      {v.retail_price !== null && (
                        <p className="text-xs font-bold tabular-nums">{formatInr(v.retail_price)}</p>
                      )}
                    </div>
                  </Link>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </main>
  );
}
