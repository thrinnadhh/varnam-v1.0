"use client";

import { useState } from "react";
import { Palette, Check, RotateCcw, Save, Loader2, CheckCircle2, AlertCircle } from "lucide-react";
import {
  DEFAULT_THEME_COLORS,
  DEFAULT_TYPOGRAPHY,
  FONT_SCALE_MAP,
  HEX_COLOR_RE,
  THEME_PRESETS,
  type FontScale,
  type HeadingFont,
  type ThemeColors,
  type ThemeTypography,
  type UiDensity,
} from "@/lib/theme/presets";
import { useShopTheme } from "@/components/theme/ThemeProvider";

const COLOR_GROUPS: Array<{
  title: string;
  fields: Array<{ key: keyof ThemeColors; label: string }>;
}> = [
  {
    title: "Canvas & Cards",
    fields: [
      { key: "bg_canvas", label: "Canvas Background" },
      { key: "card_bg", label: "Card Background" },
      { key: "card_border", label: "Card Border" },
    ],
  },
  {
    title: "Sidebar Navigation",
    fields: [
      { key: "bg_sidebar", label: "Sidebar Base" },
      { key: "sidebar_active", label: "Active Tab Highlight" },
      { key: "sidebar_text", label: "Sidebar Text" },
    ],
  },
  {
    title: "Typography & Actions",
    fields: [
      { key: "primary_text", label: "Primary Typography" },
      { key: "accent_action", label: "Main Action Button" },
      { key: "accent_alert", label: "Alert / Notification Accent" },
    ],
  },
];

type PreviewRole = "billing" | "sales" | "owner";

export function ThemeSettingsPanel() {
  const { theme, applyTheme } = useShopTheme();
  const [paletteId, setPaletteId] = useState(theme.palette_id);
  const [colors, setColors] = useState<ThemeColors>(theme.colors);
  const [typography, setTypography] = useState<ThemeTypography>(
    theme.typography ?? DEFAULT_TYPOGRAPHY
  );
  const [previewRole, setPreviewRole] = useState<PreviewRole>("billing");
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  function selectPreset(id: string, presetColors: ThemeColors) {
    setPaletteId(id);
    setColors({ ...presetColors });
    setMsg(null);
    setErr(null);
  }

  function updateKey(key: keyof ThemeColors, value: string) {
    setPaletteId("custom");
    setColors((prev) => ({ ...prev, [key]: value }));
    setMsg(null);
  }

  function handleReset() {
    setPaletteId("heritage_silk");
    setColors({ ...DEFAULT_THEME_COLORS });
    setTypography({ ...DEFAULT_TYPOGRAPHY });
    setMsg(null);
    setErr(null);
  }

  function handleDiscard() {
    setPaletteId(theme.palette_id);
    setColors({ ...theme.colors });
    setTypography({ ...(theme.typography ?? DEFAULT_TYPOGRAPHY) });
    setMsg(null);
    setErr(null);
  }

  async function handleSave() {
    for (const [k, v] of Object.entries(colors)) {
      if (!HEX_COLOR_RE.test(v.trim())) {
        setErr(`Invalid HEX color for ${k.replace(/_/g, " ")}: "${v}". Use #RRGGBB format.`);
        return;
      }
    }
    setSaving(true);
    setErr(null);
    setMsg(null);
    try {
      const res = await fetch("/api/admin/settings/theme", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ palette_id: paletteId, colors, typography }),
      });
      const json = (await res.json()) as {
        error?: string;
        palette_id?: string;
        colors?: ThemeColors;
        typography?: ThemeTypography;
      };
      if (!res.ok || !json.colors) {
        setErr(json.error || "Failed to save theme settings");
        return;
      }
      applyTheme({
        palette_id: json.palette_id || paletteId,
        colors: json.colors,
        typography: json.typography ?? typography,
      });
      setMsg("Theme & typography saved and pushed live to all staff sessions!");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to save theme");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-serif text-xl font-semibold text-[var(--primary-text)] flex items-center gap-2">
            <Palette className="h-5 w-5 text-[var(--accent-action)]" />
            Theme &amp; Appearance Engine
          </h2>
          <p className="text-xs text-[#78716C]">
            Applies live across Owner, Admin, Salesperson, and Cash Manager workspaces.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleReset}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[var(--card-border)] bg-[var(--card-bg)] px-3 text-xs font-semibold"
          >
            <RotateCcw className="h-3.5 w-3.5" /> Reset Default
          </button>
          <button
            type="button"
            onClick={handleDiscard}
            className="inline-flex min-h-[38px] items-center rounded-xl border border-[var(--card-border)] bg-[var(--card-bg)] px-3 text-xs font-semibold"
          >
            Discard
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-4 text-xs font-semibold text-white disabled:opacity-60"
            style={{ backgroundColor: colors.accent_action }}
          >
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
            Save Theme Changes
          </button>
        </div>
      </div>

      {err && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-700">
          <AlertCircle className="h-4 w-4 shrink-0" /> {err}
        </div>
      )}
      {msg && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-800">
          <CheckCircle2 className="h-4 w-4 shrink-0" /> {msg}
        </div>
      )}

      {/* Preset Library */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {THEME_PRESETS.map((preset) => {
          const active = paletteId === preset.id;
          return (
            <button
              key={preset.id}
              type="button"
              onClick={() => selectPreset(preset.id, preset.colors)}
              className={`rounded-2xl border p-3.5 text-left transition ${
                active ? "ring-2 ring-[var(--accent-action)] border-[var(--accent-action)]" : "border-[var(--card-border)]"
              } bg-[var(--card-bg)]`}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-[var(--primary-text)]">{preset.name}</span>
                {active && <Check className="h-4 w-4 text-[var(--accent-action)]" />}
              </div>
              <p className="mt-0.5 text-[10px] text-[#78716C]">{preset.description}</p>
              <div className="mt-2.5 flex gap-1.5">
                {[preset.colors.bg_sidebar, preset.colors.accent_action, preset.colors.accent_alert, preset.colors.bg_canvas].map((hex, i) => (
                  <span
                    key={i}
                    className="h-5 w-5 rounded-full border border-black/10"
                    style={{ backgroundColor: hex }}
                  />
                ))}
              </div>
            </button>
          );
        })}
      </div>

      {/* Main Split: Color Pickers + Live Dual Preview */}
      <div className="grid gap-5 lg:grid-cols-12">
        {/* Left: Custom Color Pickers */}
        <div className="space-y-4 lg:col-span-6">
          {COLOR_GROUPS.map((group) => (
            <div
              key={group.title}
              className="rounded-2xl border border-[var(--card-border)] bg-[var(--card-bg)] p-4 space-y-3"
            >
              <h3 className="text-xs font-bold uppercase tracking-wide text-[#78716C]">
                {group.title}
              </h3>
              <div className="grid gap-3 sm:grid-cols-3">
                {group.fields.map((field) => (
                  <label key={field.key} className="space-y-1 text-[11px]">
                    <span className="block font-medium text-[var(--primary-text)]">{field.label}</span>
                    <div className="flex items-center gap-1.5 rounded-xl border border-[var(--card-border)] bg-white p-1">
                      <input
                        type="color"
                        value={HEX_COLOR_RE.test(colors[field.key]) ? colors[field.key] : "#000000"}
                        onChange={(e) => updateKey(field.key, e.target.value.toUpperCase())}
                        className="h-7 w-7 cursor-pointer rounded border-0 bg-transparent p-0"
                      />
                      <input
                        type="text"
                        value={colors[field.key]}
                        onChange={(e) => updateKey(field.key, e.target.value.toUpperCase())}
                        className="w-full font-mono text-[11px] font-semibold uppercase outline-none"
                      />
                    </div>
                  </label>
                ))}
              </div>
            </div>
          ))}

          {/* Typography & Density Controls */}
          <div className="rounded-2xl border border-[var(--card-border)] bg-[var(--card-bg)] p-4 space-y-3.5">
            <h3 className="text-xs font-bold uppercase tracking-wide text-[#78716C]">
              Typography &amp; Density
            </h3>

            <div className="space-y-1.5">
              <span className="block text-[11px] font-medium text-[var(--primary-text)]">
                Letter Size ({FONT_SCALE_MAP[typography.font_scale]}×)
              </span>
              <div className="grid grid-cols-4 gap-1.5">
                {(
                  [
                    ["compact", "Compact"],
                    ["standard", "Standard"],
                    ["comfortable", "Comfy"],
                    ["large", "Large"],
                  ] as Array<[FontScale, string]>
                ).map(([val, label]) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => setTypography((p) => ({ ...p, font_scale: val }))}
                    className={`rounded-xl border px-2 py-2 text-[11px] font-semibold transition ${
                      typography.font_scale === val
                        ? "border-[var(--accent-action)] bg-[var(--accent-action)] text-white"
                        : "border-[var(--card-border)] bg-white text-[var(--primary-text)]"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <span className="block text-[11px] font-medium text-[var(--primary-text)]">
                  Heading Font
                </span>
                <div className="grid grid-cols-2 gap-1.5">
                  {(
                    [
                      ["editorial_serif", "Editorial Serif"],
                      ["modern_sans", "Modern Sans"],
                    ] as Array<[HeadingFont, string]>
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setTypography((p) => ({ ...p, heading_font: val }))}
                      className={`rounded-xl border px-2 py-2 text-[11px] font-semibold transition ${
                        typography.heading_font === val
                          ? "border-[var(--accent-action)] bg-[var(--accent-action)] text-white"
                          : "border-[var(--card-border)] bg-white text-[var(--primary-text)]"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <span className="block text-[11px] font-medium text-[var(--primary-text)]">
                  Row / Card Density
                </span>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      ["compact", "Tight"],
                      ["default", "Default"],
                      ["spacious", "Airy"],
                    ] as Array<[UiDensity, string]>
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setTypography((p) => ({ ...p, ui_density: val }))}
                      className={`rounded-xl border px-2 py-2 text-[11px] font-semibold transition ${
                        typography.ui_density === val
                          ? "border-[var(--accent-action)] bg-[var(--accent-action)] text-white"
                          : "border-[var(--card-border)] bg-white text-[var(--primary-text)]"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <label className="inline-flex items-center gap-2 text-[11px] font-medium text-[var(--primary-text)]">
              <input
                type="checkbox"
                checked={typography.tabular_nums}
                onChange={(e) =>
                  setTypography((p) => ({ ...p, tabular_nums: e.target.checked }))
                }
              />
              Tabular aligned digits on prices, Tag IDs &amp; ledgers
            </label>
          </div>
        </div>

        {/* Right: Live Interactive Preview Wireframe */}
        <div className="space-y-3 lg:col-span-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold uppercase tracking-wide text-[#78716C]">
              Live Workspace Preview
            </span>
            <div className="inline-flex rounded-xl border border-[var(--card-border)] bg-[var(--card-bg)] p-0.5 text-[11px] font-semibold">
              {(
                [
                  ["billing", "Cash Manager"],
                  ["sales", "Salesperson"],
                  ["owner", "Owner Dashboard"],
                ] as const
              ).map(([r, label]) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setPreviewRole(r)}
                  className={`rounded-lg px-2.5 py-1 transition ${
                    previewRole === r ? "bg-[var(--primary-text)] text-white" : "text-[#78716C]"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div
            className="flex min-h-[340px] overflow-hidden rounded-3xl border shadow-sm transition-colors"
            style={{
              backgroundColor: colors.bg_canvas,
              borderColor: colors.card_border,
              fontSize: `${Math.round(12 * FONT_SCALE_MAP[typography.font_scale])}px`,
              fontFamily:
                typography.heading_font === "modern_sans"
                  ? "var(--font-sans)"
                  : undefined,
            }}
          >
            {/* Mini Sidebar */}
            <aside
              className="hidden w-32 shrink-0 flex-col gap-2 p-3 sm:flex"
              style={{ backgroundColor: colors.bg_sidebar, color: colors.sidebar_text }}
            >
              <div className="mb-2 text-xs font-bold tracking-wide">Varnam</div>
              {(previewRole === "billing"
                ? ["Billing Desk", "Cash Flow", "Returns", "Unclips"]
                : previewRole === "sales"
                ? ["Home", "All Products", "Scan QR", "Intake"]
                : ["Overview", "Approvals", "Coupons", "Staff"]
              ).map((lbl, idx) => (
                <div
                  key={lbl}
                  className="rounded-lg px-2 py-1.5 text-[10px] font-semibold"
                  style={
                    idx === 0
                      ? { backgroundColor: colors.sidebar_active, color: "#FFFFFF" }
                      : { color: colors.sidebar_text, opacity: 0.8 }
                  }
                >
                  {lbl}
                </div>
              ))}
            </aside>

            {/* Mini Main Content */}
            <div className="flex flex-1 flex-col gap-3 p-3.5">
              {/* Mini Header */}
              <div
                className="flex items-center justify-between rounded-xl border px-3 py-2 text-[10px]"
                style={{ backgroundColor: colors.card_bg, borderColor: colors.card_border, color: colors.primary_text }}
              >
                <span className="font-mono font-bold">VRN · Main Branch</span>
                <span
                  className="rounded-full px-2 py-0.5 font-bold text-white"
                  style={{ backgroundColor: colors.accent_alert }}
                >
                  2 Unclip
                </span>
              </div>

              {previewRole === "billing" && (
                <div className="grid flex-1 gap-2.5 sm:grid-cols-12">
                  <div
                    className="rounded-xl border p-2.5 sm:col-span-7 space-y-2"
                    style={{ backgroundColor: colors.card_bg, borderColor: colors.card_border, color: colors.primary_text }}
                  >
                    <p className="text-[10px] font-bold uppercase opacity-70">Cart (2)</p>
                    <div className="flex items-center justify-between rounded-lg p-1.5 text-[10px]" style={{ backgroundColor: colors.bg_canvas }}>
                      <div className="flex items-center gap-2">
                        <span className="h-7 w-5 rounded" style={{ backgroundColor: colors.sidebar_active }} />
                        <div>
                          <p className="font-bold">Kanchipuram Silk</p>
                          <p className="font-mono text-[9px] opacity-65">VRN-0012 · M</p>
                        </div>
                      </div>
                      <span className="font-bold tabular-nums">₹4,500</span>
                    </div>
                    <div className="flex items-center justify-between rounded-lg p-1.5 text-[10px]" style={{ backgroundColor: colors.bg_canvas }}>
                      <div className="flex items-center gap-2">
                        <span className="h-7 w-5 rounded" style={{ backgroundColor: colors.accent_alert }} />
                        <div>
                          <p className="font-bold">Banarasi Dupatta</p>
                          <p className="font-mono text-[9px] opacity-65">VRN-0018 · FREE</p>
                        </div>
                      </div>
                      <span className="font-bold tabular-nums">₹1,800</span>
                    </div>
                  </div>

                  <div
                    className="flex flex-col justify-between rounded-xl border p-2.5 sm:col-span-5"
                    style={{ backgroundColor: colors.card_bg, borderColor: colors.card_border, color: colors.primary_text }}
                  >
                    <div className="space-y-1.5 text-[10px]">
                      <p className="font-bold">Bill Summary</p>
                      <div className="flex justify-between">
                        <span className="opacity-70">UPI + Cash</span>
                        <span className="font-mono font-bold">₹6,300</span>
                      </div>
                      <div className="rounded-lg px-2 py-1 text-[9px] font-semibold" style={{ backgroundColor: colors.bg_canvas }}>
                        FESTIVE10 · −₹300
                      </div>
                    </div>
                    <button
                      type="button"
                      className="mt-3 w-full rounded-lg py-2 text-[10px] font-bold text-white"
                      style={{ backgroundColor: colors.accent_action }}
                    >
                      Complete Bill · ₹6,000
                    </button>
                  </div>
                </div>
              )}

              {previewRole === "sales" && (
                <div className="grid flex-1 grid-cols-2 gap-2.5">
                  {["Scan QR Tag", "All Products"].map((title) => (
                    <div
                      key={title}
                      className="flex flex-col items-center justify-center rounded-2xl border p-4 text-center"
                      style={{ backgroundColor: colors.card_bg, borderColor: colors.card_border, color: colors.primary_text }}
                    >
                      <span className="mb-2 h-8 w-8 rounded-xl" style={{ backgroundColor: colors.accent_action }} />
                      <p className="text-xs font-bold">{title}</p>
                    </div>
                  ))}
                </div>
              )}

              {previewRole === "owner" && (
                <div className="grid flex-1 grid-cols-2 gap-2.5">
                  {[
                    ["Net Sales", "₹1,42,500"],
                    ["Pending Approvals", "4"],
                    ["Pending Recruits", "1"],
                    ["Today UPI", "₹38,200"],
                  ].map(([lbl, val], i) => (
                    <div
                      key={lbl}
                      className="rounded-xl border p-3"
                      style={{ backgroundColor: colors.card_bg, borderColor: colors.card_border, color: colors.primary_text }}
                    >
                      <p className="text-[9px] uppercase opacity-70">{lbl}</p>
                      <p
                        className="mt-1 text-sm font-bold tabular-nums"
                        style={{ color: i === 1 ? colors.accent_alert : colors.primary_text }}
                      >
                        {val}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
