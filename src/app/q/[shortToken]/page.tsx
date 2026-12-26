"use client";

import { use, useEffect, useState } from "react";
import { Loader2, Lock } from "lucide-react";
import Link from "next/link";
import { CustomerFloorView } from "@/components/floor/CustomerFloorView";
import { useStaffSession } from "@/hooks/useStaffSession";
import { canShowStaffControlsOnQr } from "@/lib/qr-access";
import type { PublicQrScanResponse } from "@/types/database";

export default function QrScanPage({
  params,
}: {
  params: Promise<{ shortToken: string }>;
}) {
  const { shortToken } = use(params);
  const { user, role } = useStaffSession({ redirectOnUnauth: false });
  const [payload, setPayload] = useState<PublicQrScanResponse | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    setLoading(true);
    fetch(`/api/public/qr/${encodeURIComponent(shortToken)}`, { cache: "no-store" })
      .then(async (res) => {
        const data = (await res.json()) as PublicQrScanResponse;
        if (active) setPayload(data);
      })
      .catch(() => {
        if (active) {
          setPayload({
            state: "not_found",
            tag: null,
            shop: null,
            group: null,
            scanned_item: null,
            scanned_variant: null,
            sibling_variants: [],
          });
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [shortToken]);

  if (loading || !payload) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[var(--bg)]">
        <Loader2 className="h-5 w-5 animate-spin text-[var(--accent)]" />
      </main>
    );
  }

  if (payload.state === "private_tag") {
    const isOtherShop = payload.viewer_state === "other_shop";
    return (
      <main className="flex min-h-screen items-center justify-center bg-[var(--bg)] p-6 text-center">
        <div className="w-full max-w-sm rounded-3xl border border-[var(--line)] bg-white p-8 shadow-sm">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-50 text-[#B45309]">
            <Lock className="h-6 w-6" />
          </div>
          <p className="font-mono text-[11px] font-semibold uppercase tracking-wide text-[#B45309]">
            {payload.shop?.name || "Private Showroom"}
          </p>
          <h1 className="mt-1 font-serif text-xl font-bold text-[var(--ink)]">
            {isOtherShop
              ? "This tag belongs to another showroom"
              : "This garment tag is restricted to showroom staff"}
          </h1>
          <p className="mt-2 text-xs text-[var(--muted)]">
            {isOtherShop
              ? "Switch to your own showroom dashboard to continue."
              : "Sign in with your showroom staff account to view photos, sizes, and price."}
          </p>
          <div className="mt-5">
            {isOtherShop ? (
              <Link
                href={user?.defaultHome || "/sales"}
                className="inline-flex min-h-[44px] w-full items-center justify-center rounded-xl bg-[#1C1917] px-4 text-xs font-bold text-white"
              >
                Back to My Dashboard
              </Link>
            ) : (
              <Link
                href={`/login?next=${encodeURIComponent(`/q/${shortToken}`)}`}
                className="inline-flex min-h-[44px] w-full items-center justify-center rounded-xl bg-[#B45309] px-4 text-xs font-bold text-white"
              >
                Staff Sign In
              </Link>
            )}
          </div>
        </div>
      </main>
    );
  }

  if (!payload.shop || !payload.group || !payload.scanned_variant) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[var(--bg)] p-6 text-center">
        <div className="max-w-sm rounded-3xl border border-[var(--line)] bg-white p-8">
          <h1 className="font-serif text-xl font-bold">Tag Not Assigned</h1>
          <p className="mt-1 text-xs text-[var(--muted)]">
            {payload.tag?.tag_code ? `${payload.tag.tag_code} is currently unassigned.` : "This tag is not linked to an active dress."}
          </p>
        </div>
      </main>
    );
  }

  return (
    <CustomerFloorView
      shop={payload.shop}
      group={payload.group}
      heroVariant={payload.scanned_variant}
      siblingVariants={payload.sibling_variants}
      tagCode={payload.tag?.tag_code ?? null}
      tagId={payload.tag?.short_token ?? null}
      scannedItemId={payload.scanned_item?.id ?? null}
      scannedItemSize={payload.scanned_item?.size_code ?? null}
      scannedItemStatus={payload.scanned_item?.status ?? null}
      isSoldBanner={payload.state === "sold_item"}
      showStaffLock={canShowStaffControlsOnQr(user ? { shopCode: user.shopCode, role } : null, payload.shop.shop_code)}
    />
  );
}
