"use client";

import { use, useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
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
