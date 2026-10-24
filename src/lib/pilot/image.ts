// Screenshot size policy, shared by the browser (compression) and the server
// (enforcement). Health-app screenshots stay legible at 1600px on the long
// side; JPEG keeps them to a few hundred KB instead of multi-MB PNGs.

/** Long side after compression (never upscaled). */
export const SCREENSHOT_MAX_SIDE = 1600;
/** Server refuses new uploads above these (headroom over the browser output). */
export const SCREENSHOT_SERVER_MAX_SIDE = 2000;
export const SCREENSHOT_SERVER_MAX_BYTES = 1024 * 1024;
/** Already-small JPEGs within the size limits are kept as-is (no re-encoding loss). */
const KEEP_JPEG_BYTES = 400 * 1024;

export function scaledSize(width: number, height: number, maxSide: number) {
  const scale = Math.min(1, maxSide / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/** Width/height from PNG, JPEG or WebP bytes; null when unreadable. */
export function imageDimensions(
  bytes: Uint8Array,
): { width: number; height: number } | null {
  const u16be = (i: number) => (bytes[i]! << 8) | bytes[i + 1]!;
  const u32be = (i: number) =>
    ((bytes[i]! << 24) |
      (bytes[i + 1]! << 16) |
      (bytes[i + 2]! << 8) |
      bytes[i + 3]!) >>>
    0;
  const u16le = (i: number) => bytes[i]! | (bytes[i + 1]! << 8);
  const u24le = (i: number) =>
    bytes[i]! | (bytes[i + 1]! << 8) | (bytes[i + 2]! << 16);
  const text = (s: number, e: number) =>
    String.fromCharCode(...bytes.slice(s, e));
  if (
    bytes.length >= 24 &&
    bytes[0] === 0x89 &&
    text(1, 4) === "PNG" &&
    text(12, 16) === "IHDR"
  )
    return { width: u32be(16), height: u32be(20) };
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let i = 2;
    while (i + 9 < bytes.length) {
      if (bytes[i] !== 0xff) return null;
      const marker = bytes[i + 1]!;
      if (marker === 0xff) {
        i++;
        continue;
      }
      // SOF0–SOF15 except DHT (C4), JPG (C8) and DAC (CC) carry the frame size.
      if (
        marker >= 0xc0 &&
        marker <= 0xcf &&
        ![0xc4, 0xc8, 0xcc].includes(marker)
      )
        return { width: u16be(i + 7), height: u16be(i + 5) };
      if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7)) {
        i += 2;
        continue;
      }
      i += 2 + u16be(i + 2);
    }
    return null;
  }
  if (bytes.length >= 30 && text(0, 4) === "RIFF" && text(8, 12) === "WEBP") {
    const chunk = text(12, 16);
    if (chunk === "VP8X")
      return { width: u24le(24) + 1, height: u24le(27) + 1 };
    if (chunk === "VP8L") {
      const b = (i: number) => bytes[21 + i]!;
      return {
        width: 1 + (((b(1) & 0x3f) << 8) | b(0)),
        height:
          1 + (((b(3) & 0x0f) << 10) | (b(2) << 2) | ((b(1) & 0xc0) >> 6)),
      };
    }
    if (chunk === "VP8 ")
      return { width: u16le(26) & 0x3fff, height: u16le(28) & 0x3fff };
  }
  return null;
}

/** Server-side check for a new upload; returns a Hebrew error or null. */
export function screenshotPolicyError(bytes: Uint8Array): string | null {
  if (bytes.length > SCREENSHOT_SERVER_MAX_BYTES)
    return "התמונה גדולה מדי. רעננו את העמוד ונסו שוב (התמונה נדחסת אוטומטית).";
  const size = imageDimensions(bytes);
  if (!size) return "לא הצלחנו לקרוא את התמונה. נסו צילום מסך אחר.";
  if (Math.max(size.width, size.height) > SCREENSHOT_SERVER_MAX_SIDE)
    return "רזולוציית התמונה גבוהה מדי. רעננו את העמוד ונסו שוב (התמונה מוקטנת אוטומטית).";
  return null;
}

/**
 * Browser only: resize to SCREENSHOT_MAX_SIDE and re-encode as JPEG, stepping
 * quality/size down until under the byte budget. Small JPEGs are kept.
 */
export async function compressScreenshot(file: File): Promise<File> {
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) {
    // Some browsers cannot decode every valid file; small allowed images go
    // as-is and the server still enforces bytes and pixel dimensions.
    if (
      ["image/png", "image/jpeg", "image/webp"].includes(file.type) &&
      file.size <= SCREENSHOT_SERVER_MAX_BYTES
    )
      return file;
    throw new Error(
      "פורמט התמונה אינו נתמך. בחרו צילום מסך (PNG, JPEG או WebP).",
    );
  }
  if (
    file.type === "image/jpeg" &&
    file.size <= KEEP_JPEG_BYTES &&
    Math.max(bitmap.width, bitmap.height) <= SCREENSHOT_MAX_SIDE
  )
    return file;
  for (const [side, quality] of [
    [SCREENSHOT_MAX_SIDE, 0.8],
    [SCREENSHOT_MAX_SIDE, 0.65],
    [1280, 0.65],
  ] as const) {
    const { width, height } = scaledSize(bitmap.width, bitmap.height, side);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d")!;
    // JPEG has no transparency: paint white behind transparent PNG areas.
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, width, height);
    context.drawImage(bitmap, 0, 0, width, height);
    const blob = await new Promise<Blob | null>((r) =>
      canvas.toBlob(r, "image/jpeg", quality),
    );
    if (blob && blob.size <= SCREENSHOT_SERVER_MAX_BYTES * 0.9)
      return new File([blob], file.name.replace(/\.\w+$/, "") + ".jpg", {
        type: "image/jpeg",
      });
  }
  throw new Error("לא הצלחנו להקטין את התמונה. נסו צילום מסך אחר.");
}
