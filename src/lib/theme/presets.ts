export interface ThemeColors {
  bg_canvas: string;
  bg_sidebar: string;
  sidebar_active: string;
  sidebar_text: string;
  primary_text: string;
  accent_action: string;
  accent_alert: string;
  card_bg: string;
  card_border: string;
}

export interface ShopTheme {
  palette_id: string;
  colors: ThemeColors;
}

export interface ThemePreset {
  id: string;
  name: string;
  description: string;
  colors: ThemeColors;
}

export const HEX_COLOR_RE = /^#[0-9A-Fa-f]{6}$/;

export const DEFAULT_THEME_COLORS: ThemeColors = {
  bg_canvas: "#FAF8F5",
  bg_sidebar: "#0B1B3D",
  sidebar_active: "#D97706",
  sidebar_text: "#E2E8F0",
  primary_text: "#0B1B3D",
  accent_action: "#D97706",
  accent_alert: "#C2410C",
  card_bg: "#FFFFFF",
  card_border: "#E6DDD0",
};

export const THEME_PRESETS: ThemePreset[] = [
  {
    id: "heritage_silk",
    name: "Heritage Silk Atelier",
    description: "Indigo, Saffron Gold, Madder Coral & Warm Sand",
    colors: { ...DEFAULT_THEME_COLORS },
  },
  {
    id: "peacock_brass",
    name: "Peacock & Brass",
    description: "Emerald, Antique Brass, Terracotta & Oatmeal",
    colors: {
      bg_canvas: "#F7F4EE",
      bg_sidebar: "#032B24",
      sidebar_active: "#C29438",
      sidebar_text: "#ECFDF5",
      primary_text: "#032B24",
      accent_action: "#C29438",
      accent_alert: "#C2410C",
      card_bg: "#FFFFFF",
      card_border: "#E2DACB",
    },
  },
  {
    id: "royal_mulberry",
    name: "Royal Mulberry & Sandalwood",
    description: "Plum, Sandalwood Gold, Botanical Sage & Ecru Silk",
    colors: {
      bg_canvas: "#FAF7F0",
      bg_sidebar: "#360B3F",
      sidebar_active: "#D97706",
      sidebar_text: "#F5F3FF",
      primary_text: "#360B3F",
      accent_action: "#D97706",
      accent_alert: "#0F766E",
      card_bg: "#FFFFFF",
      card_border: "#E5DDD0",
    },
  },
  {
    id: "modern_navy",
    name: "Modern Navy & Orange",
    description: "Crisp Navy, Vibrant Orange, Coral Alert & Off-White",
    colors: {
      bg_canvas: "#F8FAFC",
      bg_sidebar: "#0F172A",
      sidebar_active: "#F97316",
      sidebar_text: "#E2E8F0",
      primary_text: "#0F172A",
      accent_action: "#F97316",
      accent_alert: "#EA580C",
      card_bg: "#FFFFFF",
      card_border: "#E2E8F0",
    },
  },
];

export const THEME_COLOR_KEYS: Array<keyof ThemeColors> = [
  "bg_canvas",
  "bg_sidebar",
  "sidebar_active",
  "sidebar_text",
  "primary_text",
  "accent_action",
  "accent_alert",
  "card_bg",
  "card_border",
];

/**
 * Fail-safe sanitizer: always returns a valid 9-key HEX palette,
 * falling back cleanly to Heritage Silk Atelier for any missing/corrupt key.
 */
export function sanitizeThemeColors(raw: unknown): ThemeColors {
  const src = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const out = { ...DEFAULT_THEME_COLORS };
  for (const key of THEME_COLOR_KEYS) {
    const val = src[key];
    if (typeof val === "string" && HEX_COLOR_RE.test(val.trim())) {
      out[key] = val.trim().toUpperCase();
    }
  }
  return out;
}

export function themeToCssVars(colors: ThemeColors): Record<string, string> {
  return {
    "--bg-canvas": colors.bg_canvas,
    "--bg-sidebar": colors.bg_sidebar,
    "--sidebar-active": colors.sidebar_active,
    "--sidebar-text": colors.sidebar_text,
    "--primary-text": colors.primary_text,
    "--accent-action": colors.accent_action,
    "--accent-alert": colors.accent_alert,
    "--card-bg": colors.card_bg,
    "--card-border": colors.card_border,
    // Keep existing design token aliases harmonized
    "--bg": colors.bg_canvas,
    "--ink": colors.primary_text,
    "--accent": colors.accent_action,
    "--line": colors.card_border,
  };
}
