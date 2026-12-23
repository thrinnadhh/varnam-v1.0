"use client";

import { createContext, useCallback, useContext, useEffect, useState } from "react";
import {
  DEFAULT_THEME_COLORS,
  DEFAULT_TYPOGRAPHY,
  sanitizeThemeColors,
  sanitizeTypography,
  themeToCssVars,
  type ShopTheme,
  type ThemeColors,
  type ThemeTypography,
} from "@/lib/theme/presets";

interface ThemeContextValue {
  theme: ShopTheme;
  applyTheme: (next: Partial<ShopTheme> & { palette_id?: string; colors?: ThemeColors }) => void;
  refreshTheme: () => Promise<void>;
}

const DEFAULT_THEME: ShopTheme = {
  palette_id: "heritage_silk",
  colors: DEFAULT_THEME_COLORS,
  typography: DEFAULT_TYPOGRAPHY,
  logo_url: null,
  upi_id: null,
  receipt_footer: null,
  auto_unclip_on_checkout: true,
  auto_lock_minutes: 15,
};

const ThemeContext = createContext<ThemeContextValue>({
  theme: DEFAULT_THEME,
  applyTheme: () => {},
  refreshTheme: async () => {},
});

export function useShopTheme() {
  return useContext(ThemeContext);
}

function injectVars(colors: ThemeColors, typography: ThemeTypography) {
  if (typeof document === "undefined") return;
  const vars = themeToCssVars(colors, typography);
  const root = document.documentElement;
  for (const [k, v] of Object.entries(vars)) {
    root.style.setProperty(k, v);
  }
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setTheme] = useState<ShopTheme>(DEFAULT_THEME);

  const applyTheme = useCallback(
    (next: Partial<ShopTheme> & { palette_id?: string; colors?: ThemeColors }) => {
      setTheme((prev) => {
        const clean: ShopTheme = {
          palette_id: next.palette_id || prev.palette_id || "heritage_silk",
          colors: sanitizeThemeColors(next.colors ?? prev.colors),
          typography: sanitizeTypography(next.typography ?? prev.typography),
          logo_url: next.logo_url !== undefined ? next.logo_url : prev.logo_url,
          upi_id: next.upi_id !== undefined ? next.upi_id : prev.upi_id,
          receipt_footer:
            next.receipt_footer !== undefined ? next.receipt_footer : prev.receipt_footer,
          auto_unclip_on_checkout:
            next.auto_unclip_on_checkout !== undefined
              ? next.auto_unclip_on_checkout
              : prev.auto_unclip_on_checkout,
          auto_lock_minutes:
            next.auto_lock_minutes !== undefined
              ? next.auto_lock_minutes
              : prev.auto_lock_minutes,
        };
        injectVars(clean.colors, clean.typography);
        return clean;
      });
    },
    []
  );

  const refreshTheme = useCallback(async () => {
    try {
      const res = await fetch("/api/staff/theme", { cache: "no-store" });
      if (!res.ok) return;
      const json = (await res.json()) as Partial<ShopTheme>;
      applyTheme({
        palette_id: json.palette_id || "heritage_silk",
        colors: sanitizeThemeColors(json.colors),
        typography: sanitizeTypography(json.typography),
        logo_url: json.logo_url ?? null,
        upi_id: json.upi_id ?? null,
        receipt_footer: json.receipt_footer ?? null,
        auto_unclip_on_checkout:
          typeof json.auto_unclip_on_checkout === "boolean"
            ? json.auto_unclip_on_checkout
            : true,
        auto_lock_minutes:
          typeof json.auto_lock_minutes === "number" ? json.auto_lock_minutes : 15,
      });
    } catch {
      // Fail-safe: retain default Heritage Silk Atelier palette & typography
    }
  }, [applyTheme]);

  useEffect(() => {
    injectVars(theme.colors, theme.typography);
  }, [theme.colors, theme.typography]);

  useEffect(() => {
    void refreshTheme();
  }, [refreshTheme]);

  return (
    <ThemeContext.Provider value={{ theme, applyTheme, refreshTheme }}>
      <div
        className="varnam-theme-wrapper min-h-screen bg-[var(--bg-canvas)] text-[var(--primary-text)]"
        data-font-scale={theme.typography.font_scale}
        data-heading-font={theme.typography.heading_font}
        data-ui-density={theme.typography.ui_density}
        data-tabular-nums={String(theme.typography.tabular_nums)}
      >
        {children}
      </div>
    </ThemeContext.Provider>
  );
}
