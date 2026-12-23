"use client";

import { createContext, useCallback, useContext, useEffect, useState } from "react";
import {
  DEFAULT_THEME_COLORS,
  sanitizeThemeColors,
  themeToCssVars,
  type ShopTheme,
  type ThemeColors,
} from "@/lib/theme/presets";

interface ThemeContextValue {
  theme: ShopTheme;
  applyTheme: (next: ShopTheme) => void;
  refreshTheme: () => Promise<void>;
}

const DEFAULT_THEME: ShopTheme = {
  palette_id: "heritage_silk",
  colors: DEFAULT_THEME_COLORS,
};

const ThemeContext = createContext<ThemeContextValue>({
  theme: DEFAULT_THEME,
  applyTheme: () => {},
  refreshTheme: async () => {},
});

export function useShopTheme() {
  return useContext(ThemeContext);
}

function injectVars(colors: ThemeColors) {
  if (typeof document === "undefined") return;
  const vars = themeToCssVars(colors);
  const root = document.documentElement;
  for (const [k, v] of Object.entries(vars)) {
    root.style.setProperty(k, v);
  }
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setTheme] = useState<ShopTheme>(DEFAULT_THEME);

  const applyTheme = useCallback((next: ShopTheme) => {
    const clean: ShopTheme = {
      palette_id: next.palette_id || "heritage_silk",
      colors: sanitizeThemeColors(next.colors),
    };
    setTheme(clean);
    injectVars(clean.colors);
  }, []);

  const refreshTheme = useCallback(async () => {
    try {
      const res = await fetch("/api/staff/theme", { cache: "no-store" });
      if (!res.ok) return;
      const json = (await res.json()) as Partial<ShopTheme>;
      if (json.colors) {
        applyTheme({
          palette_id: json.palette_id || "heritage_silk",
          colors: sanitizeThemeColors(json.colors),
        });
      }
    } catch {
      // Fail-safe: retain default Heritage Silk Atelier palette
    }
  }, [applyTheme]);

  useEffect(() => {
    injectVars(theme.colors);
  }, [theme.colors]);

  useEffect(() => {
    void refreshTheme();
  }, [refreshTheme]);

  return (
    <ThemeContext.Provider value={{ theme, applyTheme, refreshTheme }}>
      <div className="varnam-theme-wrapper min-h-screen bg-[var(--bg-canvas)] text-[var(--primary-text)]">
        {children}
      </div>
    </ThemeContext.Provider>
  );
}
