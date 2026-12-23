"use client";

import { useState } from "react";
import Link from "next/link";
import { motion, AnimatePresence } from "framer-motion";
import { Lock, AlertTriangle, Check, Share2, X, QrCode } from "lucide-react";
import { formatInr } from "@/lib/billing-math";
import { buildPermanentVariantUrl } from "@/lib/qr-tokens";
import type { PublicGroupInfo, PublicShopInfo, PublicVariantCard } from "@/types/database";
import { StaffPinDrawer } from "@/components/floor/StaffPinDrawer";
import { PriceTag, StatusBadge } from "@/components/ui";
import { HangTagChip } from "@/components/ui/HangTagChip";

interface CustomerFloorViewProps {
  shop: PublicShopInfo;
  group: PublicGroupInfo;
  heroVariant: PublicVariantCard;
  siblingVariants: PublicVariantCard[];
  tagCode?: string | null;
  tagId?: string | null;
  scannedItemId?: string | null;
  scannedItemSize?: string | null;
  scannedItemStatus?: string | null;
  isSoldBanner?: boolean;
  showStaffLock?: boolean;
}

const SPRING_SNAPPY = { type: "spring" as const, stiffness: 380, damping: 30 };

export function CustomerFloorView({
  shop,
  group,
  heroVariant,
  siblingVariants,
  tagCode,
  tagId,
  scannedItemId,
  scannedItemSize,
  scannedItemStatus,
  isSoldBanner = false,
  showStaffLock = false,
}: CustomerFloorViewProps) {
  const [activeImage, setActiveImage] = useState(0);
  const [pickedIds, setPickedIds] = useState<string[]>([]);
  const [staffOpen, setStaffOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [spotlightId, setSpotlightId] = useState<string | null>(null);

  const images = heroVariant.image_urls ?? [];
  const allCards = [heroVariant, ...siblingVariants];

  function togglePick(id: string) {
    setPickedIds((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id);
      if (prev.length >= 4) return prev;
      return [...prev, id];
    });
  }

  function focusSwatch(id: string) {
    setSpotlightId(id);
    const el = document.getElementById(`card-${id}`);
    el?.scrollIntoView({ behavior: "smooth", block: "center" });
    setTimeout(() => setSpotlightId((cur) => (cur === id ? null : cur)), 1400);
  }

  function sharePermanentUrl() {
    const shareUrl = buildPermanentVariantUrl(heroVariant.id);
    const priceText =
      heroVariant.retail_price !== null ? ` · ${formatInr(heroVariant.retail_price)}` : "";
    const text = `${shop.name} — ${group.title} (${heroVariant.color_label})${priceText}`;
    if (navigator.share) {
      navigator.share({ title: group.title, text, url: shareUrl }).catch(() => {});
    } else {
      navigator.clipboard?.writeText(shareUrl).catch(() => {});
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }
  }

  const pickedCards = pickedIds
    .map((id) => allCards.find((c) => c.id === id))
    .filter(Boolean) as PublicVariantCard[];

  const heroPickIndex = pickedIds.indexOf(heroVariant.id);

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] pb-32">
      {/* Zero-chrome Editorial Header */}
      <header className="sticky top-0 z-20 flex items-center justify-between border-b border-[var(--border-warm)] bg-[#FAF7F2]/92 px-4 py-3 backdrop-blur-md">
        <div className="min-w-0">
          <Link
            href={`/shop/${shop.shop_code}`}
            className="block truncate font-serif text-xl font-bold tracking-tight text-[var(--ink-primary)]"
          >
            {shop.name}
          </Link>
          <p className="font-mono text-[10px] font-medium text-[var(--ink-muted)] tabular-nums">
            {group.group_code}
            {tagCode ? ` · ${tagCode}` : ""}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={sharePermanentUrl}
            aria-label="Share permanent product link"
            className="inline-flex min-h-[42px] items-center gap-1.5 rounded-full border border-[var(--border-warm)] bg-white px-3.5 text-xs font-semibold text-[var(--ink-primary)] transition hover:border-[#B45309]"
          >
            {copied ? <Check className="h-4 w-4 text-[#059669]" /> : <Share2 className="h-4 w-4" />}
            {copied ? "Copied" : "Share"}
          </button>
          {showStaffLock && scannedItemId && (
            <button
              type="button"
              onClick={() => setStaffOpen(true)}
              aria-label="Open staff handover drawer"
              className="flex h-[42px] w-[42px] items-center justify-center rounded-full border border-[var(--border-warm)] bg-white text-[var(--ink-muted)] transition hover:border-[var(--ink-primary)] hover:text-[var(--ink-primary)]"
            >
              <Lock className="h-4 w-4" />
            </button>
          )}
        </div>
      </header>

      {/* Sold Alert Banner */}
      {isSoldBanner && (
        <motion.div
          initial={{ opacity: 0, y: -8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.2 }}
          className="border-b border-amber-300 bg-[#FFFBEB] px-4 py-3"
        >
          <div className="mx-auto flex max-w-2xl items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#D97706]" />
            <div className="flex-1 text-xs text-amber-950">
              <p className="font-bold">This piece is already sold — browse similar styles below</p>
              <p className="mt-0.5 text-amber-800">
                Available colors in {group.title} are ready to compare.
              </p>
            </div>
            {showStaffLock && scannedItemId && (
              <button
                type="button"
                onClick={() => setStaffOpen(true)}
                className="min-h-[38px] shrink-0 rounded-lg bg-[#D97706] px-3 text-[11px] font-bold text-white"
              >
                Staff Unclip
              </button>
            )}
          </div>
        </motion.div>
      )}

      <main className="mx-auto max-w-2xl px-4 pt-4">
        {/* Hero Design Card */}
        <motion.section
          id={`card-${heroVariant.id}`}
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.24, ease: "easeOut" }}
          className={`overflow-hidden rounded-3xl border bg-white shadow-[0_8px_30px_rgba(28,25,23,0.06)] transition ${
            heroPickIndex !== -1
              ? "border-[#B45309] ring-2 ring-[#B45309] ring-offset-2 ring-offset-[#FAF7F2]"
              : "border-[var(--border-warm)]"
          }`}
        >
          <div className="relative aspect-[3/4] w-full overflow-hidden bg-[var(--bg-surface)]">
            <AnimatePresence mode="wait">
              {images[activeImage] ? (
                <motion.img
                  key={images[activeImage]}
                  src={images[activeImage]}
                  alt={`${group.title} — ${heroVariant.color_label}`}
                  initial={{ opacity: 0.4, scale: 1.02 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0.4, scale: 0.99 }}
                  transition={{ duration: 0.22 }}
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className="flex h-full items-center justify-center text-sm text-[var(--ink-muted)]">
                  No photo
                </div>
              )}
            </AnimatePresence>

            {/* Frosted Glass Floating Tag Pill */}
            <div className="absolute left-3 top-3 flex items-center gap-2">
              {tagCode && (
                <HangTagChip
                  tagCode={tagCode}
                  status={isSoldBanner ? "pending_unclip" : "available"}
                  size="md"
                  className="bg-white/85 backdrop-blur-md"
                />
              )}
              {scannedItemSize && (
                <span className="rounded-full bg-[#1C1917]/75 px-3 py-1 text-[11px] font-semibold text-white backdrop-blur-md">
                  Size {scannedItemSize}
                </span>
              )}
            </div>

            {/* Springy Pick Button */}
            <motion.button
              type="button"
              whileTap={{ scale: 0.94 }}
              transition={SPRING_SNAPPY}
              onClick={() => togglePick(heroVariant.id)}
              className={`absolute bottom-3 right-3 inline-flex min-h-[48px] items-center gap-1.5 rounded-full px-4 text-xs font-bold shadow-lg backdrop-blur-md transition ${
                heroPickIndex !== -1
                  ? "bg-[#B45309] text-white"
                  : "bg-white/92 text-[var(--ink-primary)]"
              }`}
            >
              {heroPickIndex !== -1 ? (
                <>
                  <span className="flex h-5 w-5 items-center justify-center rounded-full bg-white text-[10px] font-extrabold text-[#B45309]">
                    #{heroPickIndex + 1}
                  </span>
                  Picked
                </>
              ) : (
                <>
                  <Check className="h-4 w-4 text-[#B45309]" />
                  Pick Design
                </>
              )}
            </motion.button>
          </div>

          {images.length > 1 && (
            <div className="flex gap-2 overflow-x-auto px-4 pt-3">
              {images.map((src, idx) => (
                <button
                  key={src + idx}
                  type="button"
                  onClick={() => setActiveImage(idx)}
                  className={`h-16 w-12 shrink-0 overflow-hidden rounded-xl border-2 transition ${
                    idx === activeImage ? "border-[#B45309]" : "border-transparent opacity-75"
                  }`}
                >
                  <img src={src} alt="" className="h-full w-full object-cover" />
                </button>
              ))}
            </div>
          )}

          <div className="p-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h1 className="font-serif text-2xl font-bold leading-tight text-[var(--ink-primary)]">
                  {group.title}
                </h1>
                <p className="mt-0.5 text-sm font-semibold text-[#B45309]">{heroVariant.color_label}</p>
                {heroVariant.fabric_note && (
                  <p className="mt-0.5 text-xs text-[var(--ink-muted)]">{heroVariant.fabric_note}</p>
                )}
              </div>
              <div className="text-right">
                <PriceTag
                  amount={heroVariant.retail_price}
                  isOverride={heroVariant.is_price_override}
                  className="text-xl"
                />
                {heroVariant.approval_status === "pending_approval" && (
                  <p className="mt-1 text-[10px] font-medium text-amber-800">
                    Price confirmation at counter
                  </p>
                )}
                {heroVariant.is_price_override && heroVariant.retail_price !== null && (
                  <span className="mt-1 block">
                    <StatusBadge status="low_stock" label="Special Price" />
                  </span>
                )}
              </div>
            </div>

            <div className="stitch-divider my-4" />

            {/* Size Availability Pills (Diagonal strike-through for out of stock) */}
            <div className="flex flex-wrap gap-2">
              {heroVariant.sizes.map((s) => {
                const out = s.available_count === 0;
                return (
                  <span
                    key={s.size_code}
                    className={`inline-flex min-h-[42px] items-center rounded-full border px-4 text-xs font-semibold tabular-nums transition ${
                      out
                        ? "size-out-diagonal border-slate-200 bg-[#F1F5F9] text-[#64748B]"
                        : "border-[#059669]/30 bg-[#ECFDF5] text-[#059669]"
                    }`}
                  >
                    {s.size_code} · {out ? "Out" : `${s.available_count} left`}
                  </span>
                );
              })}
            </div>
          </div>
        </motion.section>

        {/* Interactive Horizontal Color Swatch Strip */}
        {allCards.length > 1 && (
          <section className="mt-5">
            <p className="mb-2 text-[11px] font-bold uppercase tracking-wider text-[var(--ink-muted)]">
              Color Swatches ({allCards.length})
            </p>
            <div className="flex gap-2.5 overflow-x-auto pb-1">
              {allCards.map((c) => {
                const isPicked = pickedIds.includes(c.id);
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => focusSwatch(c.id)}
                    className={`flex shrink-0 flex-col items-center gap-1 rounded-2xl border bg-white p-1.5 transition ${
                      isPicked
                        ? "border-[#B45309] ring-1 ring-[#B45309]"
                        : "border-[var(--border-warm)] hover:border-[#1C1917]"
                    }`}
                  >
                    <div className="h-11 w-11 overflow-hidden rounded-full border border-[var(--border-warm)]">
                      {c.image_urls[0] && (
                        <img src={c.image_urls[0]} alt="" className="h-full w-full object-cover" />
                      )}
                    </div>
                    <span className="max-w-[68px] truncate text-[10px] font-semibold text-[var(--ink-primary)]">
                      {c.color_label.split(" ")[0]}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>
        )}

        {/* Sibling Group Grid */}
        <section className="mt-6">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="font-serif text-xl font-bold text-[var(--ink-primary)]">
              More Designs in {group.group_code}
            </h2>
            <span className="text-[11px] font-medium text-[var(--ink-muted)]">
              Tap up to 4 to compare
            </span>
          </div>

          {siblingVariants.length === 0 ? (
            <div className="rounded-3xl border border-dashed border-[var(--border-warm)] bg-white p-6 text-center text-xs text-[var(--ink-muted)]">
              No other colors are currently available in this group.
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3.5">
              {siblingVariants.map((card, idx) => {
                const pickIdx = pickedIds.indexOf(card.id);
                const picked = pickIdx !== -1;
                const spotlit = spotlightId === card.id;
                return (
                  <motion.article
                    key={card.id}
                    id={`card-${card.id}`}
                    layout
                    transition={SPRING_SNAPPY}
                    animate={{ scale: spotlit ? 1.03 : 1 }}
                    className={`overflow-hidden rounded-2xl border bg-white shadow-[0_2px_12px_rgba(28,25,23,0.04)] transition ${
                      picked
                        ? "border-[#B45309] ring-2 ring-[#B45309] ring-offset-2 ring-offset-[#FAF7F2]"
                        : spotlit
                        ? "border-[#1C1917] ring-2 ring-[#1C1917]/25"
                        : "border-[var(--border-warm)]"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => togglePick(card.id)}
                      className="block w-full text-left"
                    >
                      <div className="relative aspect-[3/4] bg-[var(--bg-surface)]">
                        {card.image_urls[0] && (
                          <img
                            src={card.image_urls[0]}
                            alt={card.color_label}
                            className="h-full w-full object-cover"
                          />
                        )}
                        <span className="absolute left-2 top-2 rounded-full bg-[#1C1917]/70 px-2 py-0.5 font-mono text-[10px] font-semibold text-white backdrop-blur-sm">
                          #{idx + 1}
                        </span>
                        <AnimatePresence>
                          {picked && (
                            <motion.span
                              initial={{ scale: 0 }}
                              animate={{ scale: 1 }}
                              exit={{ scale: 0 }}
                              transition={SPRING_SNAPPY}
                              className="absolute right-2 top-2 flex h-7 w-7 items-center justify-center rounded-full bg-[#B45309] text-[11px] font-extrabold text-white shadow-md"
                            >
                              #{pickIdx + 1}
                            </motion.span>
                          )}
                        </AnimatePresence>
                      </div>
                      <div className="p-3">
                        <p className="truncate font-serif text-base font-bold leading-snug text-[var(--ink-primary)]">
                          {card.color_label}
                        </p>
                        <div className="mt-1 flex items-center justify-between gap-1">
                          <span className="truncate text-[11px] text-[var(--ink-muted)]">
                            {card.sizes
                              .filter((s) => s.available_count > 0)
                              .map((s) => s.size_code)
                              .join(", ")}
                          </span>
                          <PriceTag
                            amount={card.retail_price}
                            isOverride={card.is_price_override}
                            className="text-xs"
                          />
                        </div>
                      </div>
                    </button>
                  </motion.article>
                );
              })}
            </div>
          )}
        </section>

        <div className="mt-8 text-center">
          <Link
            href={`/shop/${shop.shop_code}`}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#B45309] hover:underline"
          >
            <QrCode className="h-3.5 w-3.5" />
            Browse all styles at {shop.name}
          </Link>
        </div>
      </main>

      {/* Translucent Frosted Picked Tray */}
      <AnimatePresence>
        {pickedCards.length > 0 && (
          <motion.div
            initial={{ y: 80, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 80, opacity: 0 }}
            transition={SPRING_SNAPPY}
            className="fixed bottom-4 left-4 right-4 z-30 mx-auto max-w-md rounded-2xl border border-[#B45309]/40 bg-[#1C1917]/92 px-3.5 py-2.5 text-white shadow-2xl backdrop-blur-md"
          >
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="flex -space-x-2 shrink-0">
                  {pickedCards.map((c) => (
                    <div
                      key={c.id}
                      className="h-9 w-9 overflow-hidden rounded-full border-2 border-[#FEF3C7] bg-white"
                    >
                      {c.image_urls[0] && (
                        <img src={c.image_urls[0]} alt="" className="h-full w-full object-cover" />
                      )}
                    </div>
                  ))}
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-bold">Picked {pickedCards.length}</p>
                  <p className="truncate text-[10px] text-amber-200">
                    Show Staff · Compare colors
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPickedIds([])}
                className="inline-flex min-h-[38px] shrink-0 items-center gap-1 rounded-xl bg-white/15 px-3 text-xs font-semibold hover:bg-white/25"
              >
                <X className="h-3.5 w-3.5" />
                Clear
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {showStaffLock && staffOpen && scannedItemId && (
        <StaffPinDrawer
          shortToken={tagId ?? ""}
          tagCode={tagCode ?? ""}
          itemId={scannedItemId}
          itemStatus={scannedItemStatus ?? null}
          variantId={heroVariant.id}
        />
      )}
    </div>
  );
}
