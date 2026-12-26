import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  BASE32_ALPHABET,
  buildShortQrUrl,
  formatTagCode,
  generateShortToken,
  hashStaffPin,
  isValidShortToken,
  parseScannedQrInput,
  verifyStaffPin,
} from "../src/lib/qr-tokens";
import {
  STICKER_PRESETS,
  computeStickerCellBounds,
  generateStickerSheetPdf,
} from "../src/lib/pdf-stickers";
import { toPublicVariantCard } from "../src/lib/public-queries";
import { computeCheckoutTotals, round2 } from "../src/lib/billing-math";
import {
  computeProfitAfterGst,
  suggestApparelGstRate,
  suggestApparelGstRateFromTagPrice,
} from "../src/lib/gst-hsn";
import {
  computeStackedPeriodEnd,
  verifyCashfreeWebhookSignature,
} from "../src/lib/payments/cashfree";
import {
  getSaasPlanPrice,
  normalizeSaasBillingCycle,
  normalizeSaasPlanCode,
} from "../src/lib/payments/plans";
import {
  normalizeIndianWhatsAppPhone,
  shouldAdvanceWhatsAppStatus,
  verifyMetaWebhookSignature,
} from "../src/lib/whatsapp/cloud-api";
import { sanitizeLoginNext } from "../src/lib/auth/safe-redirect";
import {
  computeOptimizedDimensions,
  computeSavedPercent,
  extensionForMime,
  replaceFileExtension,
  shouldFallbackToJpeg,
  shouldKeepOriginal,
  shouldSkipReencoding,
} from "../src/lib/media/optimize-image";
import { validateImageMagicBytes } from "../src/lib/media/constants";
import { buildWhatsAppBillUrl, normalizeIndianPhone } from "../src/lib/whatsapp";
import { buildUpiPaymentUri } from "../src/lib/upi";
import { computeCashInHand } from "../src/lib/billing/drawer-math";
import { parseScannedQrToken } from "../src/lib/billing/scan-parser";
import { buildUtf8Csv, escapeCsvCell } from "../src/lib/audit";
import { hashAppLockPin, verifyAppLockPin } from "../src/lib/auth/pin-crypto";
import { detectInAppBrowser, mapPasskeyErrorMessage } from "../src/lib/auth/passkey-support";
import { shouldTriggerAppLock } from "../src/lib/auth/app-lock-logic";

async function main() {
  console.log("Running Varnam Boutique QR verification suite...\n");

  // 1. Base32 token checks
  for (let i = 0; i < 200; i++) {
    const t = generateShortToken();
    assert.equal(t.length, 6, "Token must be 6 chars");
    assert.ok(isValidShortToken(t), `Invalid token: ${t}`);
    for (const bad of ["0", "O", "1", "I", "L"]) {
      assert.ok(!t.includes(bad), `Token ${t} contains forbidden char ${bad}`);
      assert.ok(!BASE32_ALPHABET.includes(bad), `Alphabet contains ${bad}`);
    }
  }
  const sampleUrl = buildShortQrUrl("K7M9P2", "https://vrn.app");
  assert.equal(sampleUrl, "https://vrn.app/q/K7M9P2");
  assert.ok(sampleUrl.length <= 26, `Short URL too long: ${sampleUrl.length}`);
  assert.equal(formatTagCode("VRN", 412), "VRN-0412");
  assert.deepEqual(parseScannedQrInput("https://vrn.app/q/k7m9p2"), {
    type: "token",
    value: "K7M9P2",
  });
  assert.deepEqual(parseScannedQrInput("vrn-0412"), {
    type: "tag_code",
    value: "VRN-0412",
  });
  assert.deepEqual(parseScannedQrInput("412"), {
    type: "suffix",
    value: "0412",
  });
  console.log("✓ Base32 short tokens & QR input parser passed");

  // 2. Staff PIN hashing
  const pinHash = hashStaffPin("4829");
  assert.ok(verifyStaffPin("4829", pinHash), "Correct PIN should verify");
  assert.ok(!verifyStaffPin("0000", pinHash), "Wrong PIN should fail");
  assert.ok(!verifyStaffPin("4829", null), "Missing hash should fail");
  console.log("✓ Staff PIN scrypt hash & timing-safe verify passed");

  // 3. Public payload leak check (cost_price & shelf_note MUST be stripped)
  const rawVariant = {
    id: "11111111-1111-1111-1111-111111111111",
    group_id: "22222222-2222-2222-2222-222222222222",
    color_label: "Mustard Floral",
    image_urls: ["https://media.vrn.app/test.webp"],
    retail_price: 1450,
    cost_price: 820, // STAFF ONLY
    fabric_override: "Cotton",
    dress_items: [
      { id: "a", size_code: "M", status: "available", shelf_note: "Rack B2" },
      { id: "b", size_code: "M", status: "available", shelf_note: "Rack B2" },
      { id: "c", size_code: "L", status: "sold", shelf_note: "Bag 4" },
    ],
  };
  const rawGroup = {
    id: "22222222-2222-2222-2222-222222222222",
    shop_id: "33333333-3333-3333-3333-333333333333",
    group_code: "GRP-104",
    title: "Rayon Festive Set",
    category: "Kurtis",
    fabric_note: "Rayon",
    base_price: 1200,
  };
  const card = toPublicVariantCard(rawVariant, rawGroup, true);
  const serialized = JSON.stringify(card);
  assert.ok(!serialized.includes("cost_price"), "LEAK: cost_price found in public card!");
  assert.ok(!serialized.includes("shelf_note"), "LEAK: shelf_note found in public card!");
  assert.ok(!serialized.includes("820"), "LEAK: cost value found in public card!");
  assert.ok(!serialized.includes("Rack B2"), "LEAK: shelf value found in public card!");
  assert.equal(card.retail_price, 1450, "Retail price should be preserved");
  assert.equal(card.is_price_override, true, "Price override flag should be true");
  assert.equal(card.fabric_note, "Cotton", "Fabric override should be preserved");
  assert.equal(card.available_count, 2, "Available count should be 2");
  const publicCardWithFlagFalse = toPublicVariantCard(rawVariant, rawGroup, false);
  assert.equal(
    publicCardWithFlagFalse.retail_price,
    null,
    "Selling price must be hidden when owner sets qr_public_show_price=false"
  );
  assert.ok(
    !JSON.stringify(publicCardWithFlagFalse).includes("cost_price"),
    "LEAK: cost_price found in public card!"
  );
  console.log("✓ Public payload leak check (zero cost_price/shelf_note) passed");

  // 4. PDF geometry non-overlap + actual PDF generation (50-up, 65-up, 96-up)
  const outDir = path.join(process.cwd(), "tmp-verify-pdfs");
  fs.mkdirSync(outDir, { recursive: true });

  for (const preset of ["50-up", "65-up", "96-up"] as const) {
    const spec = STICKER_PRESETS[preset];
    const boxes: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
    for (let r = 0; r < spec.rows; r++) {
      for (let c = 0; c < spec.cols; c++) {
        const b = computeStickerCellBounds(spec, c, r);
        assert.ok(b.xMm >= 0 && b.yMm >= 0, `${preset} cell out of left/top bounds`);
        assert.ok(b.xMm + b.widthMm <= 210.01, `${preset} cell exceeds A4 width`);
        assert.ok(b.yMm + b.heightMm <= 297.01, `${preset} cell exceeds A4 height`);
        assert.ok(b.qrSizeMm >= 10, `${preset} QR size too small: ${b.qrSizeMm}mm`);
        boxes.push({
          x1: b.xMm,
          y1: b.yMm,
          x2: b.xMm + b.widthMm,
          y2: b.yMm + b.heightMm,
        });
      }
    }
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i];
        const b = boxes[j];
        const overlapX = a.x1 < b.x2 - 0.01 && a.x2 > b.x1 + 0.01;
        const overlapY = a.y1 < b.y2 - 0.01 && a.y2 > b.y1 + 0.01;
        assert.ok(!(overlapX && overlapY), `${preset} overlap between cells ${i} and ${j}`);
      }
    }

    const tags = Array.from({ length: spec.perPage }, (_, i) => ({
      tag_code: formatTagCode("VRN", i + 1),
      short_token: generateShortToken(),
    }));
    const bytes = await generateStickerSheetPdf({
      shopCode: "VRN",
      batchNo: 1,
      tags,
      preset,
      shortDomain: "https://vrn.app",
    });
    const header = Buffer.from(bytes.slice(0, 5)).toString("ascii");
    assert.equal(header, "%PDF-", `${preset} invalid PDF header`);
    assert.ok(bytes.length > 2000, `${preset} PDF unexpectedly small`);
    fs.writeFileSync(path.join(outDir, `VRN-${preset}.pdf`), bytes);
    console.log(`✓ ${preset} A4 PDF verified (${boxes.length} non-overlapping cells, ${Math.round(bytes.length / 1024)} KB)`);
  }

  fs.rmSync(outDir, { recursive: true, force: true });

  // 5. Tax-inclusive billing math (taxable_value = afterBillDisc - tax_amount, zero drift)
  const incTotals = computeCheckoutTotals({
    items: [
      { description: "Silk Kurta", qty: 1, unit_price: 1120, discount_amount: 0, tax_rate: 12 },
      { description: "Cotton Dupatta", qty: 2, unit_price: 499, discount_amount: 50, tax_rate: 5 },
      { description: "Zari Stole", qty: 1, unit_price: 1000, discount_amount: 0, tax_rate: 18 },
    ],
    billDiscountAmount: 100,
    billingMode: "tax_invoice",
    isTaxInclusive: true,
  });
  for (const line of incTotals.lines) {
    const afterBillDisc = round2(line.gross - line.total_discount);
    assert.equal(
      line.taxable_value,
      round2(afterBillDisc - line.tax_amount),
      `Tax-inclusive taxable_value mismatch for ${line.description}`
    );
    assert.equal(
      round2(line.taxable_value + line.tax_amount),
      round2(afterBillDisc),
      `Tax-inclusive rounding drift for ${line.description}`
    );
    assert.equal(
      line.line_total,
      round2(afterBillDisc),
      `Tax-inclusive line_total mismatch for ${line.description}`
    );
  }
  const excTotals = computeCheckoutTotals({
    items: [
      { description: "Silk Kurta", qty: 1, unit_price: 1000, discount_amount: 100, tax_rate: 12 },
    ],
    billDiscountAmount: 0,
    billingMode: "tax_invoice",
    isTaxInclusive: false,
  });
  assert.equal(excTotals.lines[0].taxable_value, 900);
  assert.equal(excTotals.lines[0].tax_amount, 108);
  assert.equal(excTotals.lines[0].line_total, 1008);
  console.log("✓ Tax-inclusive & tax-exclusive billing math assertions passed");

  // 6. Phase 1: Sep 2025+ Indian apparel GST/HSN rate rules
  assert.equal(suggestApparelGstRate("5007", 25000), 5, "Silk saree 5007 at ₹25,000 must be 5%");
  assert.equal(suggestApparelGstRate("6204", 2400), 5, "Readymade kurta 6204 at ₹2,400 must be 5%");
  assert.equal(suggestApparelGstRate("6204", 6800), 18, "Lehenga 6204 at ₹6,800 must be 18%");
  console.log("✓ Apparel GST/HSN rate assertions passed");

  // 7. Phase 1: WhatsApp phone normalization & bill/reminder URL builder
  assert.equal(normalizeIndianPhone("+91 98765-43210"), "919876543210");
  assert.equal(normalizeIndianPhone("09876543210"), "919876543210");
  assert.equal(normalizeIndianPhone("9876543210"), "919876543210");
  const waUrl = buildWhatsAppBillUrl({
    phone: "+91 98765 43210",
    shopName: "Silk Atelier",
    invoiceNumber: "INV-0042",
    billedAtIst: "24 Dec 2026, 12:30 PM",
    grandTotal: 4500,
    amountPaid: 1500,
    balanceDue: 3000,
    dueAtIst: "31 Dec 2026, 06:00 PM",
    receiptUrl: "https://vrn.app/r/abc123",
    mode: "receipt",
  });
  assert.ok(waUrl.startsWith("https://wa.me/919876543210?text="), `Unexpected WA URL prefix: ${waUrl}`);
  const waDecoded = decodeURIComponent(waUrl.split("?text=")[1]);
  assert.ok(waDecoded.includes("4,500.00"), "WA text missing grandTotal");
  assert.ok(waDecoded.includes("1,500.00"), "WA text missing amountPaid");
  assert.ok(waDecoded.includes("3,000.00"), "WA text missing balanceDue");
  assert.ok(waDecoded.includes("31 Dec 2026, 06:00 PM"), "WA text missing due date/time");
  assert.ok(waDecoded.includes("https://vrn.app/r/abc123"), "WA text missing receipt URL");
  console.log("✓ WhatsApp bill URL & phone normalization assertions passed");

  // 8. Phase 1: NPCI UPI deep link builder
  const upiUri = buildUpiPaymentUri({
    upiId: "silk@okaxis",
    payeeName: "Silk Atelier",
    amount: 1250,
    note: "INV-0042",
  });
  assert.ok(upiUri.startsWith("upi://pay?"), `Unexpected UPI URI prefix: ${upiUri}`);
  const upiParams = new URLSearchParams(upiUri.slice("upi://pay?".length));
  assert.equal(upiParams.get("pa"), "silk@okaxis");
  assert.equal(upiParams.get("pn"), "Silk Atelier");
  assert.equal(upiParams.get("am"), "1250.00");
  assert.equal(upiParams.get("cu"), "INR");
  assert.equal(upiParams.get("tn"), "INV-0042");
  console.log("✓ NPCI UPI deep link URI assertions passed");

  // 9. U1 — Phase 2: Cash drawer expectedCashInHand calculation (including paise & zero shift)
  const drawer = computeCashInHand({
    openingFloat: 2000,
    cashCollected: 8500,
    cashIn: 500,
    cashRefunds: 1000,
    cashOut: 450,
    ownerDrops: 5000,
  });
  assert.equal(drawer.expectedCashInHand, 4550, `Expected 4550, got ${drawer.expectedCashInHand}`);
  const drawerPaise = computeCashInHand({
    openingFloat: 1000.1,
    cashCollected: 250.2,
    cashIn: 0,
    cashRefunds: 0,
    cashOut: 100.15,
    ownerDrops: 0,
  });
  assert.equal(
    drawerPaise.expectedCashInHand,
    1150.15,
    `Expected 1150.15 (no IEEE-754 drift), got ${drawerPaise.expectedCashInHand}`
  );
  const drawerZero = computeCashInHand({
    openingFloat: 0,
    cashCollected: 0,
    cashIn: 0,
    cashRefunds: 0,
    cashOut: 0,
    ownerDrops: 0,
  });
  assert.equal(drawerZero.expectedCashInHand, 0, "Zero-activity shift must be 0");
  console.log("✓ U1: Cash drawer computeCashInHand assertions passed (incl. paise & zero shift)");

  // 10. U2 — Phase 2: HID scanner QR token parser
  assert.equal(parseScannedQrToken("https://vastramqr.in/q/A4K9"), "A4K9");
  assert.equal(parseScannedQrToken("/q/A4K9?ref=rack1"), "A4K9");
  assert.equal(parseScannedQrToken("  A4K9\r\n"), "A4K9");
  assert.equal(parseScannedQrToken("A4K9"), "A4K9");
  assert.equal(parseScannedQrToken(""), null);
  assert.equal(parseScannedQrToken("   "), null);
  assert.equal(parseScannedQrToken("https://example.com/about"), null);
  assert.equal(parseScannedQrToken("not a valid qr payload!!!"), null);
  console.log("✓ U2: HID scanner parseScannedQrToken assertions passed");

  // 11. U3 — Phase 2: WhatsApp estimate & alteration_ready modes + phone normalization
  const estWa = buildWhatsAppBillUrl({
    phone: "+91 98765 43210",
    shopName: "Silk Atelier",
    invoiceNumber: "EST-QA01-00001",
    grandTotal: 3200,
    pickupAtIst: "26 Dec 2026, 05:00 PM",
    alterationNote: "Falls & pico",
    receiptUrl: "https://vrn.app/billing",
    mode: "estimate",
  });
  const altWa = buildWhatsAppBillUrl({
    phone: "09876543210",
    shopName: "Silk Atelier",
    invoiceNumber: "EST-QA01-00002",
    grandTotal: 3200,
    pickupAtIst: "27 Dec 2026, 04:00 PM",
    alterationNote: "Sleeve hem adjustment",
    receiptUrl: "https://vrn.app/billing",
    mode: "alteration_ready",
  });
  assert.ok(estWa.startsWith("https://wa.me/919876543210?text="), "Estimate WA should normalize +91");
  assert.ok(altWa.startsWith("https://wa.me/919876543210?text="), "Alteration WA should normalize leading 0");
  const estDecoded = decodeURIComponent(estWa.split("?text=")[1]);
  const altDecoded = decodeURIComponent(altWa.split("?text=")[1]);
  assert.ok(
    estDecoded.includes("EST-QA01-00001") &&
      estDecoded.includes("3,200.00") &&
      estDecoded.includes("26 Dec 2026, 05:00 PM") &&
      estDecoded.includes("Falls & pico"),
    "Estimate WA missing details"
  );
  assert.ok(
    altDecoded.includes("EST-QA01-00002") &&
      altDecoded.includes("3,200.00") &&
      altDecoded.includes("27 Dec 2026, 04:00 PM") &&
      altDecoded.includes("Sleeve hem adjustment"),
    "Alteration ready WA missing pickup/note"
  );
  console.log("✓ U3: WhatsApp estimate & alteration_ready mode assertions passed");

  // 12. U4 — Phase 2: CSV formula-injection sanitizer (escapeCsvCell & buildUtf8Csv)
  assert.equal(escapeCsvCell("=CMD|' /C calc'!A0"), "'=CMD|' /C calc'!A0");
  assert.equal(escapeCsvCell("+1+1"), "'+1+1");
  assert.equal(escapeCsvCell("-100"), "'-100");
  assert.equal(escapeCsvCell("@SUM(A1)"), "'@SUM(A1)");
  assert.equal(escapeCsvCell("Silk Saree"), "Silk Saree");
  assert.equal(escapeCsvCell("1450.00"), "1450.00");
  assert.equal(escapeCsvCell('Item "A", B'), '"Item ""A"", B"');
  const csvOut = buildUtf8Csv(["Desc", "Amount"], [["=SUM(A1)", "1450.00"], ["Tea", "50.00"]]);
  assert.ok(csvOut.startsWith("\uFEFFDesc,Amount\r\n"), "CSV must start with UTF-8 BOM");
  assert.ok(csvOut.includes("'=SUM(A1),1450.00"), "CSV must neutralize leading '=' formula");
  assert.ok(csvOut.includes("Tea,50.00"), "CSV must preserve normal text and numbers");
  console.log("✓ U4: CSV formula-injection sanitizer assertions passed");

  // 13. Passkey & App Lock Unit Tests
  const pinA = await hashAppLockPin("2580");
  const pinB = await hashAppLockPin("2580");
  assert.ok(pinA.startsWith("pbkdf2$100000$"), "PIN hash must use PBKDF2 format");
  assert.notEqual(pinA, pinB, "Each hash must use a fresh random salt");
  assert.ok(!pinA.includes("2580"), "PIN hash must never contain raw PIN");
  assert.equal(await verifyAppLockPin("2580", pinA), true, "Correct PIN should verify");
  assert.equal(await verifyAppLockPin("0000", pinA), false, "Wrong PIN should fail");
  assert.equal(await verifyAppLockPin("12a4", pinA), false, "Non-4-digit PIN should fail");
  assert.equal(await verifyAppLockPin("12", pinA), false, "Short PIN should fail");

  assert.equal(detectInAppBrowser("Mozilla/5.0 WhatsApp/2.24.0"), true);
  assert.equal(detectInAppBrowser("Mozilla/5.0 Instagram 310.0"), true);
  assert.equal(detectInAppBrowser("Mozilla/5.0 (iPhone) Safari/604.1"), false);
  assert.ok(mapPasskeyErrorMessage({ name: "NotAllowedError" }).toLowerCase().includes("cancelled"));
  assert.ok(mapPasskeyErrorMessage({ name: "InvalidStateError" }).toLowerCase().includes("already"));
  assert.ok(mapPasskeyErrorMessage({ name: "AbortError" }).toLowerCase().includes("cancelled"));
  assert.ok(mapPasskeyErrorMessage({ name: "SecurityError" }).toLowerCase().includes("domain"));

  const baseNow = 1_700_000_000_000;
  assert.equal(
    shouldTriggerAppLock({
      lockEnabled: true,
      isLocked: false,
      lastActiveAt: baseNow - 10_000,
      hiddenAt: baseNow - 8_000,
      now: baseNow,
      idleTimeoutMs: 180_000,
      lockOnBackground: true,
      backgroundGraceMs: 15_000,
    }),
    false,
    "8s away with 15s grace must not lock"
  );
  assert.equal(
    shouldTriggerAppLock({
      lockEnabled: true,
      isLocked: false,
      lastActiveAt: baseNow - 30_000,
      hiddenAt: baseNow - 25_000,
      now: baseNow,
      idleTimeoutMs: 180_000,
      lockOnBackground: true,
      backgroundGraceMs: 15_000,
    }),
    true,
    "25s away with lockOnBackground must lock"
  );
  assert.equal(
    shouldTriggerAppLock({
      lockEnabled: true,
      isLocked: false,
      lastActiveAt: baseNow - 600_000,
      hiddenAt: null,
      now: baseNow,
      idleTimeoutMs: 180_000,
      lockOnBackground: false,
      backgroundGraceMs: 15_000,
    }),
    true,
    "10m sleep jump with 3m idle timeout must lock"
  );
  assert.equal(
    shouldTriggerAppLock({
      lockEnabled: false,
      isLocked: false,
      lastActiveAt: baseNow - 999_999,
      hiddenAt: baseNow - 999_999,
      now: baseNow,
      idleTimeoutMs: 60_000,
      lockOnBackground: true,
      backgroundGraceMs: 15_000,
    }),
    false,
    "Disabled lock must never trigger"
  );
  console.log("✓ Passkey & App Lock unit assertions (pin-crypto, WebView/error map, grace logic) passed");

  // 14. PostgREST Ambiguous FK Embed Regression Check
  const walkSrcFiles = (dir: string, acc: string[] = []): string[] => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walkSrcFiles(full, acc);
      else if (/\.(ts|tsx)$/.test(entry.name)) acc.push(full);
    }
    return acc;
  };
  const multiFkPairs = [
    { from: "invoice_returns", embed: "invoices" },
    { from: "invoices", embed: "invoice_returns" },
    { from: "design_variants", embed: "dress_groups" },
    { from: "dress_groups", embed: "design_variants" },
    { from: "qr_tag_events", embed: "dress_groups" },
    { from: "dress_groups", embed: "qr_tag_events" },
  ];
  const ambiguousEmbeds: string[] = [];
  for (const file of walkSrcFiles(path.join(process.cwd(), "src"))) {
    const content = fs.readFileSync(file, "utf8");
    for (const pair of multiFkPairs) {
      const fromRe = new RegExp(
        `\\.from\\(["']${pair.from}["']\\)[\\s\\S]{0,600}?\\.select\\((["'\`])([\\s\\S]*?)\\1\\)`,
        "g"
      );
      let m: RegExpExecArray | null;
      while ((m = fromRe.exec(content)) !== null) {
        const sel = m[2];
        const embRe = new RegExp(`\\b${pair.embed}\\s*(!|\\()`, "g");
        let em: RegExpExecArray | null;
        while ((em = embRe.exec(sel)) !== null) {
          if (em[1] !== "!") {
            const line = content.slice(0, m.index).split(/\r?\n/).length;
            ambiguousEmbeds.push(`${path.relative(process.cwd(), file)}:${line} (${pair.from} -> ${pair.embed})`);
          }
        }
      }
    }
  }
  assert.deepEqual(
    ambiguousEmbeds,
    [],
    `Found unhinted ambiguous PostgREST embeds: ${ambiguousEmbeds.join(", ")}`
  );
  for (const rel of ["src/lib/billing/cashflow.ts", "src/app/api/billing/drawer/route.ts"]) {
    const txt = fs.readFileSync(path.join(process.cwd(), rel), "utf8");
    assert.ok(
      txt.includes("invoices!invoice_returns_invoice_id_fkey("),
      `${rel} must disambiguate invoice_returns -> invoices FK embed`
    );
  }
  console.log("✓ PostgREST multi-FK embed disambiguation regression check passed");

  // 15. ₹2,500 Apparel GST Slab Boundary Tests (tax-inclusive vs tax-exclusive)
  // Inclusive mode checks taxable value at 5% (price / 1.05 <= 2500 -> 5%)
  assert.equal(suggestApparelGstRateFromTagPrice("6204", 2500, true), 5, "₹2,500 inclusive stitched -> 5%");
  assert.equal(suggestApparelGstRateFromTagPrice("6204", 2600, true), 5, "₹2,600 inclusive stitched (₹2,476.19 taxable) -> 5%");
  assert.equal(suggestApparelGstRateFromTagPrice("6204", 2625, true), 5, "₹2,625 inclusive stitched (₹2,500.00 taxable) -> 5%");
  assert.equal(suggestApparelGstRateFromTagPrice("6204", 2626, true), 18, "₹2,626 inclusive stitched (₹2,500.95 taxable) -> 18%");
  // Exclusive mode compares directly against ₹2,500
  assert.equal(suggestApparelGstRateFromTagPrice("6204", 2500, false), 5, "₹2,500 exclusive stitched -> 5%");
  assert.equal(suggestApparelGstRateFromTagPrice("6204", 2600, false), 18, "₹2,600 exclusive stitched -> 18%");
  assert.equal(suggestApparelGstRateFromTagPrice("6204", 2625, false), 18, "₹2,625 exclusive stitched -> 18%");
  assert.equal(suggestApparelGstRateFromTagPrice("6204", 2626, false), 18, "₹2,626 exclusive stitched -> 18%");
  // Unstitched fabric stays flat 5% regardless of price
  assert.equal(suggestApparelGstRateFromTagPrice("5007", 15000, true), 5, "₹15,000 silk saree -> 5%");
  // Checkout math check on ₹2,600 tax-inclusive @ 5%
  const incl2600 = computeCheckoutTotals({
    items: [{ description: "Kurti", qty: 1, unit_price: 2600, discount_amount: 0, tax_rate: 5 }],
    billDiscountAmount: 0,
    billingMode: "tax_invoice",
    isTaxInclusive: true,
  });
  assert.equal(incl2600.tax_total, 123.81, "₹2,600 inclusive @ 5% GST must be ₹123.81");
  assert.equal(incl2600.lines[0].taxable_value, 2476.19, "₹2,600 inclusive @ 5% taxable must be ₹2,476.19");
  assert.equal(incl2600.grand_total, 2600, "₹2,600 inclusive grand total must stay ₹2,600");
  // Profit-after-GST helper check
  const prof = computeProfitAfterGst({
    costPrice: 1800,
    sellingPrice: 2600,
    taxRate: 5,
    isTaxInclusive: true,
    targetMarginPct: 20,
  });
  assert.equal(prof.gstAmount, 123.81);
  assert.equal(prof.taxableValue, 2476.19);
  assert.equal(prof.profitAfterGst, 676.19);
  assert.equal(prof.minInclusivePriceForCost, 1890);
  console.log("✓ ₹2,500 inclusive/exclusive GST slab boundary & profit-after-GST tests passed");

  // 16. Cashfree SaaS Billing: Web Crypto HMAC-SHA256, Replay Window, Renewal Stacking & Pricing
  const cfSecret = "cf_test_secret_12345";
  const cfBody = JSON.stringify({
    type: "PAYMENT_SUCCESS_WEBHOOK",
    data: { order: { order_id: "vqr_TEST_1", order_amount: 1999 }, payment: { payment_status: "SUCCESS" } },
  });
  const cfNowMs = 1_760_000_000_000;
  const cfTs = String(Math.floor(cfNowMs / 1000));
  const hmacKey = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(cfSecret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sigBytes = new Uint8Array(
    await crypto.subtle.sign("HMAC", hmacKey, new TextEncoder().encode(`${cfTs}${cfBody}`))
  );
  const validSig = btoa(String.fromCharCode(...sigBytes));

  assert.equal(
    (await verifyCashfreeWebhookSignature({ rawBody: cfBody, signature: validSig, timestamp: cfTs, secretKey: cfSecret, nowMs: cfNowMs })).valid,
    true,
    "Valid Cashfree HMAC signature must pass"
  );
  assert.equal(
    (await verifyCashfreeWebhookSignature({ rawBody: cfBody + " ", signature: validSig, timestamp: cfTs, secretKey: cfSecret, nowMs: cfNowMs })).valid,
    false,
    "Tampered body must fail HMAC verification"
  );
  assert.equal(
    (await verifyCashfreeWebhookSignature({ rawBody: cfBody, signature: validSig, timestamp: cfTs, secretKey: "wrong_secret", nowMs: cfNowMs })).valid,
    false,
    "Wrong secret must fail HMAC verification"
  );
  assert.equal(
    (await verifyCashfreeWebhookSignature({ rawBody: cfBody, signature: "", timestamp: cfTs, secretKey: cfSecret, nowMs: cfNowMs })).valid,
    false,
    "Missing signature header must fail"
  );
  assert.equal(
    (await verifyCashfreeWebhookSignature({ rawBody: cfBody, signature: validSig, timestamp: cfTs, secretKey: cfSecret, nowMs: cfNowMs + 6 * 60 * 1000 })).valid,
    false,
    "Expired timestamp (>5m) must fail replay check"
  );

  // Renewal stacking: early renewal extends from current expiry, expired extends from now
  const futureExpiry = new Date(cfNowMs + 10 * 24 * 60 * 60 * 1000).toISOString();
  const stacked = computeStackedPeriodEnd({ currentExpiresAt: futureExpiry, durationDays: 30, nowMs: cfNowMs });
  assert.equal(
    Math.round((new Date(stacked.periodEndIso).getTime() - cfNowMs) / (24 * 60 * 60 * 1000)),
    40,
    "Early 30-day renewal with 10 days left must stack to 40 days"
  );
  const pastExpiry = new Date(cfNowMs - 5 * 24 * 60 * 60 * 1000).toISOString();
  const fresh = computeStackedPeriodEnd({ currentExpiresAt: pastExpiry, durationDays: 30, nowMs: cfNowMs });
  assert.equal(
    Math.round((new Date(fresh.periodEndIso).getTime() - cfNowMs) / (24 * 60 * 60 * 1000)),
    30,
    "Expired 30-day renewal must start from now (30 days)"
  );

  // Server-side plan pricing registry integrity
  assert.equal(getSaasPlanPrice("starter", "monthly").amountInr, 799);
  assert.equal(getSaasPlanPrice("starter", "annual").amountInr, 7990);
  assert.equal(getSaasPlanPrice("growth", "monthly").amountInr, 1999);
  assert.equal(getSaasPlanPrice("growth", "annual").durationDays, 365);
  assert.equal(normalizeSaasPlanCode("invalid-plan"), null);
  assert.equal(normalizeSaasBillingCycle("yearly"), "annual");
  console.log("✓ Cashfree HMAC-SHA256 webhook, replay window, renewal stacking & plan pricing tests passed");

  // 17. Meta WhatsApp Cloud API: Phone Normalizer, HMAC Webhook & Status Progression Guard
  assert.equal(normalizeIndianWhatsAppPhone("9876543210"), "919876543210");
  assert.equal(normalizeIndianWhatsAppPhone("+91 98765-43210"), "919876543210");
  assert.equal(normalizeIndianWhatsAppPhone("09876543210"), "919876543210");
  assert.equal(normalizeIndianWhatsAppPhone("919876543210"), "919876543210");
  assert.equal(normalizeIndianWhatsAppPhone("12345"), null, "Short number must return null");
  assert.equal(normalizeIndianWhatsAppPhone("1234567890"), null, "Non-mobile leading digit must return null");

  const waSecret = "meta_wa_secret_xyz";
  const waRaw = JSON.stringify({ entry: [{ changes: [{ value: { statuses: [{ id: "wamid.1", status: "delivered" }] } }] }] });
  const waKey = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(waSecret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const waHex = Array.from(
    new Uint8Array(await crypto.subtle.sign("HMAC", waKey, new TextEncoder().encode(waRaw)))
  )
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  const waSig = `sha256=${waHex}`;

  assert.equal(
    (await verifyMetaWebhookSignature({ rawBody: waRaw, signatureHeader: waSig, appSecret: waSecret })).valid,
    true,
    "Valid Meta x-hub-signature-256 must pass"
  );
  assert.equal(
    (await verifyMetaWebhookSignature({ rawBody: waRaw + "x", signatureHeader: waSig, appSecret: waSecret })).valid,
    false,
    "Tampered body must fail Meta signature check"
  );
  assert.equal(
    (await verifyMetaWebhookSignature({ rawBody: waRaw, signatureHeader: waSig, appSecret: "wrong" })).valid,
    false,
    "Wrong Meta secret must fail"
  );
  assert.equal(
    (await verifyMetaWebhookSignature({ rawBody: waRaw, signatureHeader: "", appSecret: waSecret })).valid,
    false,
    "Missing Meta signature header must fail"
  );

  assert.equal(shouldAdvanceWhatsAppStatus("sent", "delivered"), true);
  assert.equal(shouldAdvanceWhatsAppStatus("delivered", "read"), true);
  assert.equal(shouldAdvanceWhatsAppStatus("read", "delivered"), false, "read must never regress to delivered");
  assert.equal(shouldAdvanceWhatsAppStatus("read", "sent"), false, "read must never regress to sent");
  assert.equal(shouldAdvanceWhatsAppStatus("delivered", "sent"), false, "delivered must never regress to sent");
  console.log("✓ Meta WhatsApp phone normalizer, HMAC-SHA256 webhook & status guard tests passed");

  // 18. Supabase Migration RLS Coverage Regression Check (100% of public tables)
  const migDir = path.join(process.cwd(), "supabase/migrations");
  const allTables = new Set<string>();
  const rlsTables = new Set<string>();
  for (const fname of fs.readdirSync(migDir).sort()) {
    if (!fname.endsWith(".sql")) continue;
    const sql = fs.readFileSync(path.join(migDir, fname), "utf8");
    for (const m of sql.matchAll(/CREATE TABLE\s+(?:IF NOT EXISTS\s+)?(?:public\.)?([a-z0-9_]+)/gi)) {
      allTables.add(m[1].toLowerCase());
    }
    for (const m of sql.matchAll(/ALTER TABLE\s+(?:ONLY\s+)?(?:public\.)?([a-z0-9_]+)\s+ENABLE ROW LEVEL SECURITY/gi)) {
      rlsTables.add(m[1].toLowerCase());
    }
  }
  const missingRls = [...allTables].filter((t) => !rlsTables.has(t)).sort();
  assert.deepEqual(missingRls, [], `Public tables missing ENABLE ROW LEVEL SECURITY: ${missingRls.join(", ")}`);
  console.log(`✓ Supabase RLS coverage regression check passed (${rlsTables.size}/${allTables.size} tables protected)`);

  // 19. Login Open-Redirect Sanitizer & shop_txn_sequences Caller Regression Check
  assert.equal(sanitizeLoginNext("/admin"), "/admin");
  assert.equal(sanitizeLoginNext("/billing?tab=due"), "/billing?tab=due");
  assert.equal(sanitizeLoginNext("/intake"), "/intake");
  assert.equal(sanitizeLoginNext("https://evil.com"), null);
  assert.equal(sanitizeLoginNext("http://evil.com/admin"), null);
  assert.equal(sanitizeLoginNext("//evil.com"), null);
  assert.equal(sanitizeLoginNext("/\\evil.com"), null);
  assert.equal(sanitizeLoginNext("/\\/evil.com"), null);
  assert.equal(sanitizeLoginNext("/admin\\evil"), null);
  assert.equal(sanitizeLoginNext("javascript:alert(1)"), null);
  assert.equal(sanitizeLoginNext("/admin\r\nSet-Cookie: x=1"), null);
  assert.equal(sanitizeLoginNext(null), null);
  assert.equal(sanitizeLoginNext(""), null);

  // Confirm shop_txn_sequences has zero direct src/ callers and every DB function touching it is SECURITY DEFINER
  const mig011 = fs.readFileSync(
    path.join(process.cwd(), "supabase/migrations/011_cash_manager_txn_ids_customers_and_cashflow.sql"),
    "utf8"
  );
  const fnMatch = mig011.match(
    /CREATE OR REPLACE FUNCTION public\.next_shop_transaction_id[\s\S]*?AS \$\$/i
  );
  assert.ok(fnMatch, "next_shop_transaction_id definition must exist in 011");
  assert.ok(/SECURITY DEFINER/i.test(fnMatch[0]), "next_shop_transaction_id must be SECURITY DEFINER");
  assert.ok(/SET search_path\s*=\s*public,\s*pg_temp/i.test(fnMatch[0]), "next_shop_transaction_id must set search_path");
  for (const file of walkSrcFiles(path.join(process.cwd(), "src"))) {
    assert.ok(
      !fs.readFileSync(file, "utf8").includes("shop_txn_sequences"),
      `Unexpected direct shop_txn_sequences reference in ${file}`
    );
  }
  console.log("✓ Login redirect sanitizer & shop_txn_sequences SECURITY DEFINER checks passed");

  // 20. Discounted ₹2,500 Apparel GST Slab Re-Evaluation & Cashfree Plan Sync Regression Check
  const discTo2500 = computeCheckoutTotals({
    items: [{ description: "Lehenga", hsn_code: "6204", qty: 1, unit_price: 2800, discount_amount: 300, tax_rate: 18 }],
    billDiscountAmount: 0,
    billingMode: "tax_invoice",
    isTaxInclusive: true,
  });
  assert.equal(discTo2500.lines[0].tax_rate, 5, "₹2,800 discounted to ₹2,500 incl. (HSN 6204) must drop to 5% GST");
  assert.equal(discTo2500.lines[0].taxable_value, 2380.95);
  assert.equal(discTo2500.tax_total, 119.05);

  const staysAbove2625 = computeCheckoutTotals({
    items: [{ description: "Bridal Kurti", hsn_code: "6204", qty: 1, unit_price: 2800, discount_amount: 100, tax_rate: 18 }],
    billDiscountAmount: 0,
    billingMode: "tax_invoice",
    isTaxInclusive: true,
  });
  assert.equal(staysAbove2625.lines[0].tax_rate, 18, "₹2,800 discounted to ₹2,700 incl. (HSN 6204) must stay 18% GST");

  const mig034 = fs.readFileSync(
    path.join(process.cwd(), "supabase/migrations/034_cashfree_saas_subscriptions.sql"),
    "utf8"
  );
  for (const col of ["plan_code", "subscription_status", "plan_billing_cycle", "plan_expires_at"]) {
    assert.ok(mig034.includes(col), `034 activate_shop_plan_from_order must sync shops.${col}`);
  }
  assert.ok(mig034.includes("INSERT INTO public.shop_subscriptions"), "034 must sync shop_subscriptions");
  console.log("✓ Discounted ₹2,500 slab re-evaluation & Cashfree plan-column sync checks passed");

  // 21. Public Variant Price-Stripping Regression Check (showPrices === false -> retail_price === null)
  const hiddenPriceCard = toPublicVariantCard(
    {
      id: "v-1",
      group_id: "g-1",
      color_label: "Ivory",
      image_urls: ["https://cdn.vastramqr.com/shops/S1/a.webp"],
      retail_price: 4950,
      fabric_override: null,
      dress_items: [{ id: "i-1", size_code: "M", status: "available" }],
    },
    {
      id: "g-1",
      shop_id: "s-1",
      group_code: "G-1",
      title: "Silk Kurti",
      category: "Kurti",
      fabric_note: "Silk",
      base_price: 4500,
    },
    false
  );
  assert.equal(hiddenPriceCard.retail_price, null, "toPublicVariantCard must null retail_price when showPrices=false");
  assert.equal(hiddenPriceCard.is_price_override, false);
  console.log("✓ Public variant price-stripping check passed (showPrices=false -> null)");

  // 22. Postgres create_checkout_invoice ₹2,500 Discount Slab Re-Evaluation Check (038)
  const mig038 = fs.readFileSync(
    path.join(process.cwd(), "supabase/migrations/038_gst_discount_slab_reeval.sql"),
    "utf8"
  );
  assert.ok(mig038.includes("/ 1.05, 2) ELSE"), "038 must compute inclusive 5% taxable value before ₹2,500 check");
  assert.ok(mig038.includes("> 2500 THEN"), "038 must branch on statutory ₹2,500 threshold");
  assert.ok(/SECURITY DEFINER/i.test(mig038), "038 create_checkout_invoice must stay SECURITY DEFINER");
  console.log("✓ Postgres 038 ₹2,500 discounted GST slab re-evaluation check passed");

  // 23. Client WebP Optimizer Pure Helpers & Server Magic-Byte Validation
  // Landscape 2400x1800 -> 1600x1200
  const land = computeOptimizedDimensions(2400, 1800, 1600);
  assert.deepEqual(land, { width: 1600, height: 1200, resized: true });
  // Portrait 1800x2400 -> 1200x1600
  const port = computeOptimizedDimensions(1800, 2400, 1600);
  assert.deepEqual(port, { width: 1200, height: 1600, resized: true });
  // Small image never upscaled
  const small = computeOptimizedDimensions(800, 600, 1600);
  assert.deepEqual(small, { width: 800, height: 600, resized: false });

  // iOS Safari silent PNG fallback detection + extension mapping
  assert.equal(shouldFallbackToJpeg("image/webp", "image/png"), true, "Safari PNG fallback must trigger JPEG");
  assert.equal(shouldFallbackToJpeg("image/webp", "image/webp"), false, "Native WebP must not trigger fallback");
  assert.equal(extensionForMime("image/webp"), ".webp");
  assert.equal(extensionForMime("image/jpeg"), ".jpg");
  assert.equal(replaceFileExtension("saree.HEIC", "image/webp"), "saree.webp");
  assert.equal(replaceFileExtension("saree.png", "image/jpeg"), "saree.jpg");

  // Smart skip already-small WebP (<= 250 KB, <= 1600px)
  assert.equal(
    shouldSkipReencoding({ mimeType: "image/webp", byteLength: 180 * 1024, width: 1200, height: 1600 }),
    true
  );
  assert.equal(
    shouldSkipReencoding({ mimeType: "image/webp", byteLength: 400 * 1024, width: 1200, height: 1600 }),
    false
  );
  assert.equal(
    shouldSkipReencoding({ mimeType: "image/webp", byteLength: 120 * 1024, width: 2400, height: 1800 }),
    false
  );
  assert.equal(
    shouldKeepOriginal({ originalMime: "image/jpeg", originalBytes: 200_000, encodedBytes: 240_000, withinDimensionBounds: true }),
    true
  );
  assert.equal(computeSavedPercent(2_000_000, 200_000), 90);

  // Server magic-byte checks: real RIFF....WEBP accepted; spoofed HTML/SVG/PNG-as-WEBP rejected
  const realWebp = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20]);
  assert.equal(validateImageMagicBytes(realWebp, "image/webp"), true, "Valid RIFF....WEBP must pass");
  const fakeSvg = new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>");
  assert.equal(validateImageMagicBytes(fakeSvg, "image/webp"), false, "SVG spoofed as WebP must fail");
  const fakeHtml = new TextEncoder().encode("<!doctype html><html><script>alert(1)</script></html>");
  assert.equal(validateImageMagicBytes(fakeHtml, "image/webp"), false, "HTML spoofed as WebP must fail");
  const pngHeader = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
  assert.equal(validateImageMagicBytes(pngHeader, "image/webp"), false, "PNG bytes spoofed as WebP must fail");
  console.log("✓ Client WebP optimizer helpers & server magic-byte validation tests passed");

  console.log("\nAll automated verification checks passed!");
}

main().catch((err) => {
  console.error("Verification failed:", err);
  process.exit(1);
});
