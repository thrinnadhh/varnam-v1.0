"use client";

export interface CompressedImageResult {
  blob: Blob;
  file: File;
  mimeType: "image/webp" | "image/jpeg";
  originalBytes: number;
  compressedBytes: number;
  width: number;
  height: number;
}

const MAX_DIMENSION = 1200;
const INITIAL_WEBP_QUALITY = 0.82;
const RETRY_WEBP_QUALITY = 0.68;
const ADAPTIVE_TARGET_BYTES = 350 * 1024; // 350 KB
const JPEG_FALLBACK_QUALITY = 0.8;

function canvasToBlob(
  canvas: HTMLCanvasElement,
  type: string,
  quality: number
): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob), type, quality));
}

function loadImageElement(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Corrupted or unsupported image file."));
    };
    img.src = url;
  });
}

/**
 * Zero-dependency browser image compressor targeting 150–300 KB WebP dress photos:
 * - Scales longest edge down to <= 1200px (never upscales)
 * - Encodes WebP at quality 0.82; if > 350 KB, retries once at quality 0.68
 * - Falls back automatically to JPEG (0.80) if browser lacks WebP canvas encode
 */
export async function compressImage(file: File): Promise<CompressedImageResult> {
  if (!file.type || !file.type.startsWith("image/")) {
    throw new Error("Please select a valid image file (JPEG, PNG, or WebP).");
  }

  let source: ImageBitmap | HTMLImageElement;
  let naturalWidth: number;
  let naturalHeight: number;
  let closeBitmap: (() => void) | null = null;

  if (typeof createImageBitmap === "function") {
    try {
      const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
      source = bmp;
      naturalWidth = bmp.width;
      naturalHeight = bmp.height;
      closeBitmap = () => bmp.close();
    } catch {
      const img = await loadImageElement(file);
      source = img;
      naturalWidth = img.naturalWidth;
      naturalHeight = img.naturalHeight;
    }
  } else {
    const img = await loadImageElement(file);
    source = img;
    naturalWidth = img.naturalWidth;
    naturalHeight = img.naturalHeight;
  }

  try {
    const longest = Math.max(naturalWidth, naturalHeight);
    const scale = longest > MAX_DIMENSION ? MAX_DIMENSION / longest : 1;
    const width = Math.max(1, Math.round(naturalWidth * scale));
    const height = Math.max(1, Math.round(naturalHeight * scale));

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas context unavailable.");
    ctx.drawImage(source as CanvasImageSource, 0, 0, width, height);

    let mimeType: "image/webp" | "image/jpeg" = "image/webp";
    let blob = await canvasToBlob(canvas, "image/webp", INITIAL_WEBP_QUALITY);

    // Detect browsers that silently fall back to PNG on unsupported WebP encode
    if (!blob || blob.type !== "image/webp") {
      mimeType = "image/jpeg";
      blob = await canvasToBlob(canvas, "image/jpeg", JPEG_FALLBACK_QUALITY);
    } else if (blob.size > ADAPTIVE_TARGET_BYTES) {
      const smaller = await canvasToBlob(canvas, "image/webp", RETRY_WEBP_QUALITY);
      if (smaller && smaller.type === "image/webp" && smaller.size < blob.size) {
        blob = smaller;
      }
    }

    if (!blob) {
      throw new Error("Failed to compress image.");
    }

    const ext = mimeType === "image/webp" ? "webp" : "jpg";
    const baseName = file.name.replace(/\.[^.]+$/, "") || "dress";
    const outFile = new File([blob], `${baseName}.${ext}`, { type: mimeType });

    return {
      blob,
      file: outFile,
      mimeType,
      originalBytes: file.size,
      compressedBytes: blob.size,
      width,
      height,
    };
  } finally {
    closeBitmap?.();
  }
}

export function formatBytesCompact(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
