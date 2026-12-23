"use client";

import { useState } from "react";
import { Upload, Download, CheckCircle2, AlertCircle, Loader2, ArrowRight } from "lucide-react";
import { apiFetch, ApiError } from "@/lib/api/client";
import { BulkPriceMathBar } from "@/components/intake/BulkPriceMathBar";
import {
  applyBulkPriceMath,
  validateBulkPriceSpec,
  type PriceMathOperator,
  type PriceRoundingMode,
} from "@/lib/pricing/bulk-math";

const SYSTEM_FIELDS: Array<{
  key: string;
  label: string;
  required: boolean;
  aliases: string[];
}> = [
  { key: "group_name", label: "Group Name", required: true, aliases: ["group_name", "style_group", "group", "style"] },
  { key: "variant_name", label: "Variant / Design Name", required: true, aliases: ["variant_name", "design_name", "design", "variant", "name"] },
  { key: "material", label: "Material / Fabric", required: true, aliases: ["material", "fabric", "fabric_type", "cloth"] },
  { key: "size", label: "Size", required: true, aliases: ["size", "size_code"] },
  { key: "retail_price", label: "Retail Price", required: true, aliases: ["retail_price", "sale_price", "price", "mrp"] },
  { key: "color", label: "Color", required: false, aliases: ["color", "colour", "shade"] },
  { key: "shelf_note", label: "Shelf / Rack Location", required: false, aliases: ["shelf_note", "rack", "rack_location", "location", "shelf"] },
  { key: "qr_code", label: "QR Tag ID", required: false, aliases: ["qr_code", "tag_id", "display_code", "tag_code"] },
  { key: "image_url", label: "Image URL", required: false, aliases: ["image_url", "photo_url", "photo", "image"] },
];

function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"' && line[i + 1] === '"') {
      cur += '"';
      i++;
    } else if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (ch === "," && !inQuotes) {
      out.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function parseCsv(text: string): { headers: string[]; rows: Array<Record<string, string>> } {
  const clean = text.replace(/^\uFEFF/, "");
  const lines = clean.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length === 0) return { headers: [], rows: [] };

  // Lowercase every CSV header automatically
  const headers = parseCsvLine(lines[0]).map((h) => h.trim().toLowerCase());
  const rows = lines.slice(1).map((line) => {
    const vals = parseCsvLine(line);
    const obj: Record<string, string> = {};
    headers.forEach((h, idx) => {
      obj[h] = vals[idx] ?? "";
    });
    return obj;
  });
  return { headers, rows };
}

export function CsvImportWizard({ onOpenTaggingTable }: { onOpenTaggingTable: () => void }) {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [headers, setHeaders] = useState<string[]>([]);
  const [rows, setRows] = useState<Array<Record<string, string>>>([]);
  const [originalRows, setOriginalRows] = useState<Array<Record<string, string>>>([]);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [mathOp, setMathOp] = useState<PriceMathOperator>("*");
  const [mathOperand, setMathOperand] = useState("");
  const [mathRounding, setMathRounding] = useState<PriceRoundingMode>("nearest_1");
  const [autoAssignQr, setAutoAssignQr] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dryRun, setDryRun] = useState<{
    ready_count: number;
    error_count: number;
    duplicate_count: number;
    remaining_quota: number;
    row_errors: Array<{ row_index: number; raw_row: Record<string, unknown>; reason: string }>;
  } | null>(null);
  const [summary, setSummary] = useState<{
    imported_count: number;
    failed_count: number;
    errors: Array<{ row_index: number; reason: string }>;
  } | null>(null);

  function downloadSample() {
    const sample =
      "group_name,variant_name,material,color,size,retail_price,shelf_note,qr_code,image_url\n" +
      "Kanjeevaram Festive,Ruby Zari Border,Silk,Ruby,M,4850,Rack A1,,\n" +
      "Jaipur Cotton Edit,Indigo Block Print,Cotton,Indigo,L,1650,Rack A2,,\n";
    const blob = new Blob([sample], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "varnam-intake-template.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleFile(file: File) {
    setError(null);
    const text = await file.text();
    const parsed = parseCsv(text);
    if (parsed.headers.length === 0 || parsed.rows.length === 0) {
      setError("CSV file is empty or missing data rows.");
      return;
    }

    // Auto-match lowercase CSV headers to system fields
    const autoMap: Record<string, string> = {};
    for (const f of SYSTEM_FIELDS) {
      const match = parsed.headers.find(
        (h) => h === f.key || f.aliases.includes(h)
      );
      if (match) autoMap[f.key] = match;
    }

    setHeaders(parsed.headers);
    setRows(parsed.rows);
    setOriginalRows(parsed.rows.map((r) => ({ ...r })));
    setMapping(autoMap);
    setStep(2);
  }

  const priceCol = mapping["retail_price"] || "";
  const operandNum = Number(mathOperand);
  const mathSpecValid =
    Boolean(priceCol) &&
    mathOperand.trim() !== "" &&
    validateBulkPriceSpec({ operator: mathOp, operand: operandNum, rounding: mathRounding }) === null;

  const mathPreview = rows.map((r) => {
    const raw = priceCol ? Number((r[priceCol] || "").replace(/[₹,\s]/g, "")) : NaN;
    if (!mathSpecValid || !Number.isFinite(raw)) return null;
    return applyBulkPriceMath(raw, { operator: mathOp, operand: operandNum, rounding: mathRounding });
  });
  const invalidMathCount = mathSpecValid ? mathPreview.filter((p) => p && !p.ok).length : 0;

  function applyCsvMath() {
    if (!priceCol || !mathSpecValid || invalidMathCount > 0) return;
    setRows((prev) =>
      prev.map((row, idx) => {
        const res = mathPreview[idx];
        if (!res || !res.ok || res.value === null) return row;
        return { ...row, [priceCol]: String(res.value) };
      })
    );
    setMathOperand("");
    setDryRun(null);
  }

  function resetCsvMath() {
    setRows(originalRows.map((r) => ({ ...r })));
    setMathOperand("");
    setDryRun(null);
  }

  function downloadUpdatedCsv() {
    const lines = [
      headers.join(","),
      ...rows.map((r) =>
        headers.map((h) => `"${String(r[h] ?? "").replace(/"/g, '""')}"`).join(",")
      ),
    ];
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "varnam-updated-prices.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  async function runDryRun() {
    setError(null);
    setBusy(true);
    try {
      const res = await apiFetch<NonNullable<typeof dryRun>>("/api/intake/csv-validate", {
        method: "POST",
        body: JSON.stringify({ column_mapping: mapping, rows }),
      });
      setDryRun(res);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Dry-run validation failed");
    } finally {
      setBusy(false);
    }
  }

  function downloadFailedRows() {
    if (!dryRun || dryRun.row_errors.length === 0) return;
    const cols = [...headers, "error_reason"];
    const lines = [
      cols.join(","),
      ...dryRun.row_errors.map((e) =>
        cols
          .map((c) => {
            const v = c === "error_reason" ? e.reason : String(e.raw_row[c] ?? "");
            return `"${v.replace(/"/g, '""')}"`;
          })
          .join(",")
      ),
    ];
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "varnam-failed-rows.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  async function runImport() {
    setError(null);
    setBusy(true);
    try {
      const res = await apiFetch<{
        imported_count: number;
        failed_count: number;
        errors: Array<{ row_index: number; reason: string }>;
      }>("/api/intake/csv-import", {
        method: "POST",
        body: JSON.stringify({
          column_mapping: mapping,
          rows,
          auto_assign_qr: autoAssignQr,
        }),
      });
      setSummary(res);
      setStep(3);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "CSV import failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-3xl border border-[#E6DDD0] bg-white p-5 space-y-4">
      {error && (
        <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {step === 1 && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-serif text-lg font-semibold">Step 1: Upload CSV</h2>
              <p className="text-xs text-[#78716C]">
                Mixed-case headers are automatically converted to lowercase and matched.
              </p>
            </div>
            <button
              type="button"
              onClick={downloadSample}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#E6DDD0] px-3 py-2 text-xs font-semibold hover:bg-[#FAF7F2]"
            >
              <Download className="h-3.5 w-3.5" /> Sample CSV
            </button>
          </div>

          <label className="flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed border-[#E6DDD0] bg-[#FAF7F2] py-12 text-center hover:border-[#B45309]">
            <Upload className="h-8 w-8 text-[#B45309]" />
            <p className="mt-2 text-sm font-semibold">Pick a .csv file</p>
            <p className="text-[11px] text-[#78716C]">UTF-8 CSV up to 500 rows</p>
            <input
              type="file"
              accept=".csv,text/csv"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleFile(f);
              }}
            />
          </label>
        </div>
      )}

      {step === 2 && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="font-serif text-lg font-semibold">Step 2: Column Matcher ({rows.length} rows)</h2>
              <p className="text-xs text-[#78716C]">
                All CSV headers synced to lowercase. Adjust any dropdown before importing.
              </p>
            </div>
            <button type="button" onClick={() => setStep(1)} className="text-xs font-semibold text-[#78716C] underline">
              Change File
            </button>
          </div>

          <div className="overflow-x-auto rounded-2xl border border-[#E6DDD0]">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#F3EDE4] text-[11px] uppercase text-[#78716C]">
                <tr>
                  <th className="px-3 py-2">System Field</th>
                  <th className="px-3 py-2">Lowercase CSV Column</th>
                  <th className="px-3 py-2">Sample (Row 1)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E6DDD0]">
                {SYSTEM_FIELDS.map((f) => {
                  const chosen = mapping[f.key] || "";
                  return (
                    <tr key={f.key}>
                      <td className="px-3 py-2 font-semibold">
                        {f.label}
                        {f.required && <span className="ml-1 text-rose-600">*</span>}
                      </td>
                      <td className="px-3 py-2">
                        <select
                          value={chosen}
                          onChange={(e) =>
                            setMapping((prev) => ({ ...prev, [f.key]: e.target.value }))
                          }
                          className="w-full rounded-lg border border-[#E6DDD0] bg-white px-2.5 py-1.5 font-mono text-xs"
                        >
                          <option value="">-- Skip --</option>
                          {headers.map((h) => (
                            <option key={h} value={h}>
                              {h}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-3 py-2 text-[#78716C]">
                        {chosen ? rows[0]?.[chosen] || "—" : "—"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <label className="flex items-center gap-2 text-xs font-medium">
            <input
              type="checkbox"
              checked={autoAssignQr}
              onChange={(e) => setAutoAssignQr(e.target.checked)}
            />
            Auto-assign free sequential QR tags to rows without a Tag ID
          </label>

          {dryRun && (
            <div className="rounded-2xl border border-[#E6DDD0] bg-[#FAF7F2] p-3 text-xs space-y-2">
              <p className="font-bold">
                Dry-Run: <span className="text-emerald-700">{dryRun.ready_count} Ready</span> ·{" "}
                <span className="text-rose-700">{dryRun.error_count} Errors</span> ·{" "}
                <span className="text-amber-700">{dryRun.duplicate_count} Duplicates</span>{" "}
                <span className="text-[#78716C]">({dryRun.remaining_quota} quota left)</span>
              </p>
              {dryRun.row_errors.length > 0 && (
                <button
                  type="button"
                  onClick={downloadFailedRows}
                  className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-rose-700"
                >
                  <Download className="h-3 w-3" /> Download Failed Rows CSV
                </button>
              )}
            </div>
          )}

          {priceCol && rows.length > 0 && (
            <div className="space-y-2">
              {mathSpecValid && (
                <div className="overflow-x-auto rounded-xl border border-[#E4D7C5] bg-[#FAF6F0]/60 p-2.5 text-[11px]">
                  <p className="mb-1.5 font-semibold text-[#1B2A4A]">
                    Live Price Preview (first 5 rows):
                  </p>
                  <div className="space-y-1 font-mono tabular-nums">
                    {rows.slice(0, 5).map((r, i) => {
                      const prev = mathPreview[i];
                      return (
                        <div key={i} className="flex items-center justify-between gap-2">
                          <span className="truncate text-[#5C554E]">
                            Row {i + 1}: {r[mapping["variant_name"]] || r[mapping["group_name"]] || "Item"}
                          </span>
                          <span className={prev?.ok ? "text-[#1F6E58] font-semibold" : "text-[#C84B31] font-semibold"}>
                            ₹{r[priceCol]} → {prev?.ok ? `₹${prev.value}` : prev?.error || "Invalid"}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
              <BulkPriceMathBar
                selectedCount={rows.length}
                unitLabel="CSV rows"
                mode="csv"
                operator={mathOp}
                operand={mathOperand}
                rounding={mathRounding}
                invalidCount={invalidMathCount}
                error={
                  mathOperand.trim() !== ""
                    ? validateBulkPriceSpec({ operator: mathOp, operand: operandNum, rounding: mathRounding })
                    : null
                }
                onOperatorChange={setMathOp}
                onOperandChange={setMathOperand}
                onRoundingChange={setMathRounding}
                onReset={resetCsvMath}
                onDownloadCsv={downloadUpdatedCsv}
                onApply={applyCsvMath}
              />
            </div>
          )}

          <div className="flex gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void runDryRun()}
              className="flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-2xl border border-[#E6DDD0] bg-white text-xs font-bold text-[#1C1917]"
            >
              Dry-Run Validate
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void runImport()}
              className="flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-2xl bg-[#1C1917] text-sm font-bold text-white disabled:opacity-50"
            >
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}
              Import {rows.length} Row(s)
            </button>
          </div>
        </div>
      )}

      {step === 3 && summary && (
        <div className="space-y-4 text-center py-4">
          <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-600" />
          <h2 className="font-serif text-xl font-semibold">
            Imported {summary.imported_count} dress(es)
          </h2>
          {summary.failed_count > 0 && (
            <div className="rounded-2xl border border-amber-200 bg-amber-50 p-3 text-left text-xs text-amber-900 space-y-1">
              <p className="font-bold">{summary.failed_count} row warning(s):</p>
              {summary.errors.slice(0, 10).map((e, i) => (
                <p key={i}>
                  Row {e.row_index}: {e.reason}
                </p>
              ))}
            </div>
          )}
          <button
            type="button"
            onClick={onOpenTaggingTable}
            className="inline-flex min-h-[46px] items-center gap-2 rounded-xl bg-[#1C1917] px-5 text-xs font-bold text-white"
          >
            Open Tagging Table <ArrowRight className="h-4 w-4" />
          </button>
        </div>
      )}
    </div>
  );
}
