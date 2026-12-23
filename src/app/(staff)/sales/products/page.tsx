"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { Loader2, Search, MapPin } from "lucide-react";
import { apiFetch } from "@/lib/api/client";
import { formatInr } from "@/lib/billing-math";

interface ProductCard {
  id: string;
  group_id: string;
  group_code: string;
  group_title: string;
  category: string | null;
  color_label: string;
  material: string | null;
  retail_price: number;
  approval_status?: string;
  primary_photo_url: string | null;
  sizes: Array<{ size_code: string; available_count: number }>;
  available_count: number;
  primary_display_code: string | null;
  primary_short_token: string | null;
  shelf_notes?: string[];
}

function AllProductsInner() {
  const searchParams = useSearchParams();
  const handover = searchParams.get("handover") === "true";

  const [products, setProducts] = useState<ProductCard[]>([]);
  const [materials, setMaterials] = useState<string[]>([]);
  const [selectedMaterials, setSelectedMaterials] = useState<string[]>([]);
  const [sizeFilter, setSizeFilter] = useState("");
  const [q, setQ] = useState("");
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (selectedMaterials.length > 0) params.set("material", selectedMaterials.join(","));
      if (sizeFilter) params.set("size", sizeFilter);
      if (q.trim()) params.set("q", q.trim());
      if (handover) params.set("handover", "true");

      const data = await apiFetch<{
        products: ProductCard[];
        available_materials: string[];
      }>(`/api/sales/products?${params.toString()}`);

      setProducts(data.products ?? []);
      setMaterials(data.available_materials ?? []);
    } finally {
      setLoading(false);
    }
  }, [handover, q, selectedMaterials, sizeFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  function toggleMaterial(m: string) {
    setSelectedMaterials((prev) =>
      prev.includes(m) ? prev.filter((x) => x !== m) : [...prev, m]
    );
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="font-serif text-2xl font-semibold text-[#1C1917]">All Products</h1>
        <p className="text-xs text-[#78716C]">
          Browse live boutique stock and filter by dress material or size.
        </p>
      </div>

      {/* Sticky Filter Bar */}
      <div className="sticky top-14 z-20 space-y-3 rounded-2xl border border-[#E6DDD0] bg-[#FAF7F2]/95 p-3.5 backdrop-blur">
        <div className="flex flex-wrap gap-2">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#78716C]" />
            <input
              type="text"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search style, color, material..."
              className="min-h-[40px] w-full rounded-xl border border-[#E6DDD0] bg-white pl-8 pr-3 text-xs outline-none focus:border-[#B45309]"
            />
          </div>
          <select
            value={sizeFilter}
            onChange={(e) => setSizeFilter(e.target.value)}
            className="min-h-[40px] rounded-xl border border-[#E6DDD0] bg-white px-3 text-xs font-medium"
          >
            <option value="">All Sizes</option>
            {["XS", "S", "M", "L", "XL", "XXL", "FREE"].map((sz) => (
              <option key={sz} value={sz}>
                Size {sz}
              </option>
            ))}
          </select>
        </div>

        {/* Material / Fabric Filter Chips */}
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => setSelectedMaterials([])}
            className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
              selectedMaterials.length === 0
                ? "bg-[#1C1917] text-white"
                : "border border-[#E6DDD0] bg-white text-[#78716C]"
            }`}
          >
            All Materials
          </button>
          {materials.map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => toggleMaterial(m)}
              className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
                selectedMaterials.includes(m)
                  ? "bg-[#B45309] text-white"
                  : "border border-[#E6DDD0] bg-white text-[#1C1917]"
              }`}
            >
              {m}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <div className="flex items-center justify-center gap-2 py-16 text-xs text-[#78716C]">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading products...
        </div>
      ) : products.length === 0 ? (
        <div className="rounded-3xl border border-dashed border-[#E6DDD0] bg-white p-12 text-center text-xs text-[#78716C]">
          No dresses match the selected filters.
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
          {products.map((p) => {
            const href = p.primary_short_token ? `/q/${p.primary_short_token}` : `/v/${p.id}`;
            return (
              <Link
                key={p.id}
                href={href}
                className="overflow-hidden rounded-2xl border border-[#E6DDD0] bg-white transition hover:border-[#B45309]"
              >
                <div className="relative aspect-[3/4] bg-[#F3EDE4]">
                  {p.primary_photo_url && (
                    <img
                      src={p.primary_photo_url}
                      alt={p.color_label}
                      className="h-full w-full object-cover"
                    />
                  )}
                  {p.material && (
                    <span className="absolute left-2 top-2 rounded-full bg-white/90 px-2 py-0.5 text-[10px] font-semibold text-[#1C1917] backdrop-blur">
                      {p.material}
                    </span>
                  )}
                </div>
                <div className="space-y-1 p-3">
                  <p className="truncate font-mono text-[10px] font-bold text-[#B45309]">
                    {p.group_code}
                  </p>
                  <p className="truncate text-xs font-semibold text-[#1C1917]">{p.color_label}</p>
                  <p className="text-xs font-bold tabular-nums">{formatInr(p.retail_price)}</p>
                  {p.approval_status === "pending_approval" && (
                    <span className="inline-flex rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-900">
                      Pending Approval
                    </span>
                  )}
                  <div className="flex flex-wrap gap-1 pt-0.5">
                    {p.sizes.slice(0, 4).map((s) => (
                      <span
                        key={s.size_code}
                        className="rounded bg-[#F3EDE4] px-1.5 py-0.5 text-[10px] font-medium"
                      >
                        {s.size_code}
                      </span>
                    ))}
                  </div>
                  {!handover && p.shelf_notes && p.shelf_notes.length > 0 && (
                    <p className="flex items-center gap-1 pt-1 text-[10px] text-[#78716C]">
                      <MapPin className="h-3 w-3" /> {p.shelf_notes[0]}
                    </p>
                  )}
                </div>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default function SalesProductsPage() {
  return (
    <Suspense fallback={<div className="p-8 text-xs text-[#78716C]">Loading products...</div>}>
      <AllProductsInner />
    </Suspense>
  );
}
