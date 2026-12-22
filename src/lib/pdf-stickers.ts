import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import QRCode from "qrcode";
import type { StickerPreset } from "@/types/database";
import { buildShortQrUrl } from "@/lib/qr-tokens";

const MM_TO_PT = 72 / 25.4;
const A4_WIDTH_MM = 210;
const A4_HEIGHT_MM = 297;

export interface StickerTagInput {
  tag_code: string;
  short_token: string;
}

export interface StickerPresetSpec {
  preset: StickerPreset;
  label: string;
  description: string;
  cols: number;
  rows: number;
  perPage: number;
  marginXMm: number;
  marginTopMm: number;
  marginBottomMm: number;
  gapXMm: number;
  gapYMm: number;
  layout: "below" | "beside" | "compact";
  errorCorrection: "M" | "Q";
}

export const STICKER_PRESETS: Record<StickerPreset, StickerPresetSpec> = {
  "50-up": {
    preset: "50-up",
    label: "50-up (5 × 10) [Recommended]",
    description: "Best scan reliability on inkjet/laser. Bold ID below QR.",
    cols: 5,
    rows: 10,
    perPage: 50,
    marginXMm: 7,
    marginTopMm: 14,
    marginBottomMm: 10,
    gapXMm: 2.5,
    gapYMm: 2.2,
    layout: "below",
    errorCorrection: "M",
  },
  "65-up": {
    preset: "65-up",
    label: "65-up (5 × 13) [Pre-cut A4]",
    description: "Matches standard Indian pre-cut A4 sheets. ID beside QR to preserve QR height.",
    cols: 5,
    rows: 13,
    perPage: 65,
    marginXMm: 4.5,
    marginTopMm: 12,
    marginBottomMm: 10,
    gapXMm: 2.5,
    gapYMm: 0.4,
    layout: "beside",
    errorCorrection: "M",
  },
  "96-up": {
    preset: "96-up",
    label: "96-up (8 × 12) [Laser / Thermal Printer Only]",
    description: "Ultra-compact tags. Use only high-DPI laser or thermal printers.",
    cols: 8,
    rows: 12,
    perPage: 96,
    marginXMm: 6,
    marginTopMm: 14,
    marginBottomMm: 10,
    gapXMm: 1.5,
    gapYMm: 1.5,
    layout: "compact",
    errorCorrection: "Q",
  },
};

export interface StickerCellBounds {
  xMm: number;
  yMm: number;
  widthMm: number;
  heightMm: number;
  qrSizeMm: number;
}

export function computeStickerCellBounds(
  spec: StickerPresetSpec,
  col: number,
  row: number
): StickerCellBounds {
  const usableW = A4_WIDTH_MM - spec.marginXMm * 2 - spec.gapXMm * (spec.cols - 1);
  const usableH =
    A4_HEIGHT_MM - spec.marginTopMm - spec.marginBottomMm - spec.gapYMm * (spec.rows - 1);
  const widthMm = usableW / spec.cols;
  const heightMm = usableH / spec.rows;

  const xMm = spec.marginXMm + col * (widthMm + spec.gapXMm);
  const yMm = spec.marginTopMm + row * (heightMm + spec.gapYMm);

  let qrSizeMm = 0;
  if (spec.layout === "beside") {
    qrSizeMm = Math.min(heightMm - 2.4, widthMm * 0.46);
  } else if (spec.layout === "below") {
    qrSizeMm = Math.min(heightMm - 7.5, widthMm - 4);
  } else {
    qrSizeMm = Math.min(heightMm - 5.2, widthMm - 2);
  }

  return { xMm, yMm, widthMm, heightMm, qrSizeMm: Math.max(10, qrSizeMm) };
}

/**
 * Generates an A4 printable PDF with crisp vector QR modules (guaranteed 4-module white quiet zone)
 * and bold human-readable Tag IDs (shop prefix + large 4-digit suffix).
 */
export async function generateStickerSheetPdf(options: {
  shopCode: string;
  batchNo: number;
  tags: StickerTagInput[];
  preset: StickerPreset;
  shortDomain?: string;
}): Promise<Uint8Array> {
  const { shopCode, batchNo, tags, preset, shortDomain } = options;
  const spec = STICKER_PRESETS[preset];
  const pdfDoc = await PDFDocument.create();
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);

  const pageW = A4_WIDTH_MM * MM_TO_PT;
  const pageH = A4_HEIGHT_MM * MM_TO_PT;

  const pagesCount = Math.max(1, Math.ceil(tags.length / spec.perPage));

  for (let p = 0; p < pagesCount; p++) {
    const page = pdfDoc.addPage([pageW, pageH]);
    const slice = tags.slice(p * spec.perPage, (p + 1) * spec.perPage);
    const firstCode = slice[0]?.tag_code ?? "—";
    const lastCode = slice[slice.length - 1]?.tag_code ?? "—";

    // Header
    page.drawText(
      `${shopCode.toUpperCase()}  •  Batch #${batchNo}  •  ${firstCode} – ${lastCode}  •  ${spec.preset}`,
      {
        x: spec.marginXMm * MM_TO_PT,
        y: pageH - 8.5 * MM_TO_PT,
        size: 8.5,
        font: fontBold,
        color: rgb(0.15, 0.12, 0.11),
      }
    );
    page.drawText(`Page ${p + 1} of ${pagesCount}`, {
      x: (A4_WIDTH_MM - spec.marginXMm - 20) * MM_TO_PT,
      y: pageH - 8.5 * MM_TO_PT,
      size: 7.5,
      font: fontRegular,
      color: rgb(0.42, 0.38, 0.35),
    });

    // Footer tip
    page.drawText(
      "Tip: Attach stickers to blank cardstock hang-tags rather than directly onto delicate fabrics.",
      {
        x: spec.marginXMm * MM_TO_PT,
        y: 4.5 * MM_TO_PT,
        size: 6.5,
        font: fontRegular,
        color: rgb(0.45, 0.4, 0.38),
      }
    );

    // Draw sticker cells
    for (let idx = 0; idx < slice.length; idx++) {
      const tag = slice[idx];
      const col = idx % spec.cols;
      const row = Math.floor(idx / spec.cols);
      const cell = computeStickerCellBounds(spec, col, row);

      const cellX = cell.xMm * MM_TO_PT;
      const cellYFromTop = cell.yMm * MM_TO_PT;
      const cellW = cell.widthMm * MM_TO_PT;
      const cellH = cell.heightMm * MM_TO_PT;
      const cellY = pageH - cellYFromTop - cellH;

      // Subtle cut border guide
      page.drawRectangle({
        x: cellX,
        y: cellY,
        width: cellW,
        height: cellH,
        borderColor: rgb(0.84, 0.81, 0.78),
        borderWidth: 0.4,
        color: rgb(1, 1, 1),
      });

      const qrUrl = buildShortQrUrl(tag.short_token, shortDomain);
      const qr = QRCode.create(qrUrl, {
        errorCorrectionLevel: spec.errorCorrection,
      });
      const moduleCount = qr.modules.size;
      const quietModules = 4; // Guaranteed 4-module white quiet zone
      const totalModules = moduleCount + quietModules * 2;
      const qrSizePt = cell.qrSizeMm * MM_TO_PT;
      const modSize = qrSizePt / totalModules;

      let qrOriginX = cellX + (cellW - qrSizePt) / 2;
      let qrOriginY = cellY + cellH - qrSizePt - 1.2 * MM_TO_PT;

      if (spec.layout === "beside") {
        qrOriginX = cellX + 1.2 * MM_TO_PT;
        qrOriginY = cellY + (cellH - qrSizePt) / 2;
      } else if (spec.layout === "compact") {
        qrOriginX = cellX + (cellW - qrSizePt) / 2;
        qrOriginY = cellY + cellH - qrSizePt - 0.8 * MM_TO_PT;
      }

      // White quiet-zone background
      page.drawRectangle({
        x: qrOriginX,
        y: qrOriginY,
        width: qrSizePt,
        height: qrSizePt,
        color: rgb(1, 1, 1),
      });

      // Vector QR dark modules
      for (let r = 0; r < moduleCount; r++) {
        for (let c = 0; c < moduleCount; c++) {
          if (qr.modules.get(r, c)) {
            const mx = qrOriginX + (c + quietModules) * modSize;
            const my = qrOriginY + qrSizePt - (r + quietModules + 1) * modSize;
            page.drawRectangle({
              x: mx,
              y: my,
              width: modSize + 0.05,
              height: modSize + 0.05,
              color: rgb(0, 0, 0),
            });
          }
        }
      }

      // Human-readable Tag ID (prefix smaller, 4-digit suffix large & bold)
      const [prefix, suffix] = tag.tag_code.includes("-")
        ? tag.tag_code.split("-")
        : [shopCode.toUpperCase(), tag.tag_code];

      if (spec.layout === "beside") {
        const textX = qrOriginX + qrSizePt + 1.6 * MM_TO_PT;
        const centerY = cellY + cellH / 2;
        page.drawText(`${prefix}-`, {
          x: textX,
          y: centerY + 1.6 * MM_TO_PT,
          size: 6.2,
          font: fontRegular,
          color: rgb(0.35, 0.3, 0.28),
        });
        page.drawText(suffix, {
          x: textX,
          y: centerY - 2.6 * MM_TO_PT,
          size: 11.5,
          font: fontBold,
          color: rgb(0, 0, 0),
        });
        page.drawText(tag.short_token, {
          x: textX,
          y: centerY - 6.0 * MM_TO_PT,
          size: 5.5,
          font: fontRegular,
          color: rgb(0.45, 0.4, 0.38),
        });
      } else if (spec.layout === "below") {
        const fullLabel = `${prefix}-`;
        const pWidth = fontRegular.widthOfTextAtSize(fullLabel, 6.2);
        const sWidth = fontBold.widthOfTextAtSize(suffix, 10.5);
        const startX = cellX + (cellW - (pWidth + sWidth)) / 2;
        const baseLineY = cellY + 2.2 * MM_TO_PT;
        page.drawText(fullLabel, {
          x: startX,
          y: baseLineY + 0.5,
          size: 6.2,
          font: fontRegular,
          color: rgb(0.35, 0.3, 0.28),
        });
        page.drawText(suffix, {
          x: startX + pWidth,
          y: baseLineY,
          size: 10.5,
          font: fontBold,
          color: rgb(0, 0, 0),
        });
      } else {
        // compact 96-up
        const sWidth = fontBold.widthOfTextAtSize(tag.tag_code, 5.8);
        page.drawText(tag.tag_code, {
          x: cellX + Math.max(1, (cellW - sWidth) / 2),
          y: cellY + 1.4 * MM_TO_PT,
          size: 5.8,
          font: fontBold,
          color: rgb(0, 0, 0),
        });
      }
    }
  }

  return pdfDoc.save();
}
