export interface OptimizeImageOptions {
  maxEdge?: number;
  quality?: number;
  skipWebpBelowBytes?: number;
  maxUploadBytes?: number;
}

export interface OptimizedImageStats {
  originalBytes: number;
  optimizedBytes: number;
  savedPercent: number;
  mimeType: "image/webp" | "image/jpeg" | "image/png";
  width: number;
  height: number;
  skipped: boolean;
  usedJpegFallback: boolean;
}

export interface OptimizedImageResult {
  file: File;
  blob: Blob;
  stats: OptimizedImageStats;
}

export const DEFAULT_MAX_EDGE = 1600;
export const DEFAULT_QUALITY = 0.82;
export const DEFAULT_SKIP_WEBP_BYTES = 250 * 1024; // 250 KB
export const DEFAULT_MAX_UPLOAD_BYTES = 1_500_000; // 1.5 MB aligned with /api/media/upload

/**
 * Pure helper: resize longest edge to `maxEdge`, preserving aspect ratio, never upscaling.
 */
export function computeOptimizedDimensions(
  naturalWidth: number,
  naturalHeight: number,
  maxEdge = DEFAULT_MAX_EDGE
): { width: number; height: number; resized: boolean } {
  const w = Math.max(1, Math.round(naturalWidth));
  const h = Math.max(1, Math.round(naturalHeight));
  const longest = Math.max(w, h);
  if (longest <= maxEdge) {
    return { width: w, height: h, resized: false };
  }
  const scale = maxEdge / longest;
  return {
    width: Math.max(1, Math.round(w * scale)),
    height: Math.max(1, Math.round(h * scale)),
    resized: true,
  };
}

/**
 * Pure helper: map MIME type strictly to matching file extension so magic-byte checks align.
 */
export function extensionForMime(mimeType: string): ".webp" | ".jpg" | ".png" {
  const norm = mimeType.toLowerCase().trim();
  if (norm === "image/webp") return ".webp";
  if (norm === "image/jpeg" || norm === "image/jpg") return ".jpg";
  return ".png";
}

export function replaceFileExtension(filename: string, mimeType: string): string {
  const ext = extensionForMime(mimeType);
  const base = (filename || "image").replace(/\.[^/.]+$/, "").trim() || "image";
  return `${base}${ext}`;
}

/**
 * Pure helper: detect iOS Safari silent PNG fallback when encoding `image/webp`.
 */
export function shouldFallbackToJpeg(requestedMime: string, actualBlobType: string): boolean {
  return (
    requestedMime.toLowerCase() === "image/webp" &&
    actualBlobType.toLowerCase() !== "image/webp"
  );
}

/**
 * Pure helper: skip re-encoding already-small WebP images within dimension bounds.
 */
export function shouldSkipReencoding(params: {
  mimeType: string;
  byteLength: number;
  width: number;
  height: number;
  maxEdge?: number;
  skipBelowBytes?: number;
}): boolean {
  const maxEdge = params.maxEdge ?? DEFAULT_MAX_EDGE;
  const skipBelow = params.skipBelowBytes ?? DEFAULT_SKIP_WEBP_BYTES;
  return (
    params.mimeType.toLowerCase() === "image/webp" &&
    params.byteLength <= skipBelow &&
    params.width <= maxEdge &&
    params.height <= maxEdge
  );
}

export function computeSavedPercent(originalBytes: number, optimizedBytes: number): number {
  if (originalBytes <= 0) return 0;
  const pct = ((originalBytes - optimizedBytes) / originalBytes) * 100;
  return Math.max(0, Math.round(pct * 10) / 10);
}

/**
 * Pure helper: avoid bloating an already-valid file that fits within bounds.
 */
export function shouldKeepOriginal(params: {
  originalMime: string;
  originalBytes: number;
  encodedBytes: number;
  withinDimensionBounds: boolean;
  maxUploadBytes?: number;
}): boolean {
  const maxUpload = params.maxUploadBytes ?? DEFAULT_MAX_UPLOAD_BYTES;
  const isAllowed = ["image/webp", "image/jpeg", "image/png"].includes(
    params.originalMime.toLowerCase()
  );
  return (
    isAllowed &&
    params.withinDimensionBounds &&
    params.originalBytes <= maxUpload &&
    params.encodedBytes > params.originalBytes
  );
}

function canvasToBlob(canvas: HTMLCanvasElement, mime: string, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (b) => {
        if (b) resolve(b);
        else reject(new Error(`Canvas encoding failed for ${mime}`));
      },
      mime,
      quality
    );
  });
}

function loadViaImageElement(file: File): Promise<{
  source: HTMLImageElement;
  width: number;
  height: number;
  cleanup: () => void;
}> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      resolve({
        source: img,
        width: img.naturalWidth,
        height: img.naturalHeight,
        cleanup: () => URL.revokeObjectURL(objectUrl),
      });
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error("Failed to decode image file"));
    };
    img.src = objectUrl;
  });
}

async function decodeImageSource(file: File): Promise<{
  source: ImageBitmap | HTMLImageElement;
  width: number;
  height: number;
  cleanup: () => void;
}> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        cleanup: () => bitmap.close(),
      };
    } catch {
      // Fall back to HTMLImageElement if createImageBitmap fails on older browsers
    }
  }
  return loadViaImageElement(file);
}

/**
 * Shared browser-side WebP optimizer for all Vastram OS image uploads.
 * - Longest edge max 1600px (never upscales)
 * - Encodes to WebP quality 0.82 (EXIF/GPS stripped automatically by canvas redraw)
 * - Detects iOS Safari silent PNG fallback and re-encodes as JPEG on white background
 * - Always closes ImageBitmap and resets canvas dimensions in `finally` to prevent mobile GPU leaks
 */
export async function optimizeImageForUpload(
  file: File,
  options: OptimizeImageOptions = {}
): Promise<OptimizedImageResult> {
  const maxEdge = options.maxEdge ?? DEFAULT_MAX_EDGE;
  const quality = options.quality ?? DEFAULT_QUALITY;
  const skipBelowBytes = options.skipWebpBelowBytes ?? DEFAULT_SKIP_WEBP_BYTES;
  const maxUploadBytes = options.maxUploadBytes ?? DEFAULT_MAX_UPLOAD_BYTES;

  const decoded = await decodeImageSource(file);
  const canvas = document.createElement("canvas");

  try {
    const { width, height, resized } = computeOptimizedDimensions(
      decoded.width,
      decoded.height,
      maxEdge
    );

    // Smart skip: already-small WebP within dimension bounds (no generational quality loss)
    if (
      shouldSkipReencoding({
        mimeType: file.type,
        byteLength: file.size,
        width: decoded.width,
        height: decoded.height,
        maxEdge,
        skipBelowBytes,
      })
    ) {
      return {
        file,
        blob: file,
        stats: {
          originalBytes: file.size,
          optimizedBytes: file.size,
          savedPercent: 0,
          mimeType: "image/webp",
          width: decoded.width,
          height: decoded.height,
          skipped: true,
          usedJpegFallback: false,
        },
      };
    }

    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("Unable to initialize canvas context for image optimization");
    }

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(decoded.source, 0, 0, width, height);

    let blob = await canvasToBlob(canvas, "image/webp", quality);
    let usedJpegFallback = false;

    // iOS Safari silent PNG fallback guard: fill white + re-encode JPEG
    if (shouldFallbackToJpeg("image/webp", blob.type)) {
      usedJpegFallback = true;
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(decoded.source, 0, 0, width, height);
      blob = await canvasToBlob(canvas, "image/jpeg", quality);
    }

    const finalMime = (
      blob.type === "image/webp" || blob.type === "image/jpeg" || blob.type === "image/png"
        ? blob.type
        : usedJpegFallback
          ? "image/jpeg"
          : "image/webp"
    ) as "image/webp" | "image/jpeg" | "image/png";

    // Never bloat an already-valid smaller file that fits within bounds
    if (
      shouldKeepOriginal({
        originalMime: file.type,
        originalBytes: file.size,
        encodedBytes: blob.size,
        withinDimensionBounds: !resized,
        maxUploadBytes,
      })
    ) {
      return {
        file,
        blob: file,
        stats: {
          originalBytes: file.size,
          optimizedBytes: file.size,
          savedPercent: 0,
          mimeType: file.type as "image/webp" | "image/jpeg" | "image/png",
          width: decoded.width,
          height: decoded.height,
          skipped: true,
          usedJpegFallback: false,
        },
      };
    }

    const outName = replaceFileExtension(file.name, finalMime);
    const outFile = new File([blob], outName, {
      type: finalMime,
      lastModified: Date.now(),
    });

    return {
      file: outFile,
      blob,
      stats: {
        originalBytes: file.size,
        optimizedBytes: outFile.size,
        savedPercent: computeSavedPercent(file.size, outFile.size),
        mimeType: finalMime,
        width,
        height,
        skipped: false,
        usedJpegFallback,
      },
    };
  } finally {
    decoded.cleanup();
    canvas.width = 0;
    canvas.height = 0;
  }
}

/**
 * Concurrency-capped batch optimizer (default 2 files at a time for mobile stability).
 */
export async function optimizeImagesWithConcurrency(
  files: File[],
  options: OptimizeImageOptions = {},
  concurrency = 2
): Promise<OptimizedImageResult[]> {
  const limit = Math.max(1, Math.min(3, Math.floor(concurrency)));
  const results: OptimizedImageResult[] = new Array(files.length);
  let cursor = 0;

  async function worker() {
    while (cursor < files.length) {
      const idx = cursor++;
      results[idx] = await optimizeImageForUpload(files[idx], options);
    }
  }

  await Promise.all(Array.from({ length: Math.min(limit, files.length) }, () => worker()));
  return results;
}
