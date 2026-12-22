export const MAX_IMAGE_UPLOAD_BYTES = 1_572_864; // 1.5 MB strict cap

/**
 * Verifies real binary magic bytes match declared MIME type:
 * - WebP: bytes 0..3 === 'RIFF' AND bytes 8..11 === 'WEBP'
 * - JPEG: bytes 0..2 === 0xFF 0xD8 0xFF
 */
export function validateImageMagicBytes(
  bytes: Uint8Array,
  declaredMime: string
): boolean {
  if (declaredMime === "image/webp") {
    if (bytes.length < 12) return false;
    const isRiff =
      bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46;
    const isWebp =
      bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50;
    return isRiff && isWebp;
  }
  if (declaredMime === "image/jpeg") {
    if (bytes.length < 3) return false;
    return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }
  return false;
}
