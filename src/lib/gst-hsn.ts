export interface ApparelHsnPreset {
  code: string;
  label: string;
  category: "unstitched" | "stitched";
  defaultRate: 5 | 18;
  thresholdInr?: number;
}

/**
 * Indian Apparel GST presets aligned with Sep 22, 2025+ GST Council rules:
 * - Unstitched sarees / dress fabric (Chapters 50–55): 5% flat regardless of value.
 * - Stitched garments / made-ups (Chapters 61–63): 5% up to ₹2,500/piece, 18% above ₹2,500/piece.
 */
export const APPAREL_HSN_PRESETS: ApparelHsnPreset[] = [
  { code: "5007", label: "Silk Sarees & Woven Silk Fabric", category: "unstitched", defaultRate: 5 },
  { code: "5208", label: "Cotton Sarees & Light Woven Cotton", category: "unstitched", defaultRate: 5 },
  { code: "5209", label: "Heavy Cotton / Handloom Fabric", category: "unstitched", defaultRate: 5 },
  { code: "5407", label: "Synthetic / Georgette / Organza Sarees", category: "unstitched", defaultRate: 5 },
  { code: "5512", label: "Blended / Rayon / Modal Unstitched Fabric", category: "unstitched", defaultRate: 5 },
  { code: "6109", label: "T-Shirts & Knitted Tops", category: "stitched", defaultRate: 5, thresholdInr: 2500 },
  { code: "6203", label: "Men's Suits, Trousers & Blazers", category: "stitched", defaultRate: 5, thresholdInr: 2500 },
  { code: "6204", label: "Women's Kurtis, Lehengas, Dresses & Suits", category: "stitched", defaultRate: 5, thresholdInr: 2500 },
  { code: "6205", label: "Men's Shirts & Kurtas", category: "stitched", defaultRate: 5, thresholdInr: 2500 },
  { code: "6206", label: "Women's Blouses & Shirts", category: "stitched", defaultRate: 5, thresholdInr: 2500 },
  { code: "6302", label: "Dupattas, Scarves & Bed/Home Made-Ups", category: "stitched", defaultRate: 5, thresholdInr: 2500 },
];

const FLAT_5_PREFIXES = ["50", "51", "52", "53", "54", "55"];

export function suggestApparelGstRate(hsnCode: string | null | undefined, pieceTaxableValue: number): 5 | 18 {
  const code = (hsnCode ?? "").trim().replace(/\s+/g, "");
  const chapter = code.slice(0, 2);

  if (FLAT_5_PREFIXES.includes(chapter)) {
    return 5;
  }

  // Chapters 61, 62, 63 (and default apparel fallback)
  return pieceTaxableValue > 2500 ? 18 : 5;
}
