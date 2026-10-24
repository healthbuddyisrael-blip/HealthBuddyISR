import test from "node:test";
import assert from "node:assert/strict";
import {
  SCREENSHOT_MAX_SIDE,
  SCREENSHOT_SERVER_MAX_BYTES,
  imageDimensions,
  scaledSize,
  screenshotPolicyError,
} from "../src/lib/pilot/image.ts";

const png = (width: number, height: number, extra = 0) => {
  const b = new Uint8Array(33 + extra);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13], 0);
  b.set(
    [...("IHDR" as string)].map((c) => c.charCodeAt(0)),
    12,
  );
  new DataView(b.buffer).setUint32(16, width);
  new DataView(b.buffer).setUint32(20, height);
  return b;
};
const jpeg = (width: number, height: number) => {
  // SOI, APP0 (16-byte segment), SOF0 with height/width.
  const app0 = [0xff, 0xe0, 0x00, 0x10, ...new Array(14).fill(0)];
  const sof = [
    0xff,
    0xc0,
    0x00,
    0x11,
    0x08,
    height >> 8,
    height & 255,
    width >> 8,
    width & 255,
    3,
    ...new Array(9).fill(0),
  ];
  return new Uint8Array([0xff, 0xd8, ...app0, ...sof, 0xff, 0xd9]);
};
const webpVp8x = (width: number, height: number) => {
  const b = new Uint8Array(30);
  const t = (s: string, at: number) =>
    b.set(
      [...s].map((c) => c.charCodeAt(0)),
      at,
    );
  t("RIFF", 0);
  t("WEBP", 8);
  t("VP8X", 12);
  const w = width - 1,
    h = height - 1;
  b.set(
    [
      w & 255,
      (w >> 8) & 255,
      (w >> 16) & 255,
      h & 255,
      (h >> 8) & 255,
      (h >> 16) & 255,
    ],
    24,
  );
  return b;
};
const webpVp8l = (width: number, height: number) => {
  const b = new Uint8Array(30);
  const t = (s: string, at: number) =>
    b.set(
      [...s].map((c) => c.charCodeAt(0)),
      at,
    );
  t("RIFF", 0);
  t("WEBP", 8);
  t("VP8L", 12);
  const w = width - 1,
    h = height - 1;
  b[20] = 0x2f;
  b[21] = w & 0xff;
  b[22] = ((w >> 8) & 0x3f) | ((h & 0x03) << 6);
  b[23] = (h >> 2) & 0xff;
  b[24] = (h >> 10) & 0x0f;
  return b;
};

test("screenshots are scaled to 1600px on the long side, never upscaled", () => {
  assert.equal(SCREENSHOT_MAX_SIDE, 1600);
  assert.deepEqual(scaledSize(1290, 2796, 1600), { width: 738, height: 1600 });
  assert.deepEqual(scaledSize(2796, 1290, 1600), { width: 1600, height: 738 });
  assert.deepEqual(scaledSize(750, 1334, 1600), { width: 750, height: 1334 });
});

test("dimensions are read from PNG, JPEG and WebP bytes", () => {
  assert.deepEqual(imageDimensions(png(1290, 2796)), {
    width: 1290,
    height: 2796,
  });
  assert.deepEqual(imageDimensions(jpeg(738, 1600)), {
    width: 738,
    height: 1600,
  });
  assert.deepEqual(imageDimensions(webpVp8x(1080, 2400)), {
    width: 1080,
    height: 2400,
  });
  assert.deepEqual(imageDimensions(webpVp8l(500, 1000)), {
    width: 500,
    height: 1000,
  });
  assert.equal(imageDimensions(new Uint8Array([1, 2, 3, 4])), null);
});

test("server refuses uncompressed uploads: too many pixels or bytes", () => {
  assert.equal(screenshotPolicyError(jpeg(738, 1600)), null);
  assert.equal(screenshotPolicyError(png(1600, 900)), null);
  assert.match(
    screenshotPolicyError(png(1290, 2796))!,
    /רזולוציית התמונה גבוהה מדי/,
  );
  assert.match(screenshotPolicyError(webpVp8x(3000, 4000))!, /רזולוציית/);
  assert.match(
    screenshotPolicyError(png(800, 800, SCREENSHOT_SERVER_MAX_BYTES))!,
    /גדולה מדי/,
  );
  assert.match(
    screenshotPolicyError(new Uint8Array([0xff, 0xd8, 0, 0]))!,
    /לא הצלחנו לקרוא/,
  );
});

test("every upload path compresses before sending", async () => {
  const { readFileSync } = await import("node:fs");
  for (const file of [
    "src/components/weekly/bulk-evidence.tsx",
    "src/components/weekly/days-section.tsx",
    "src/components/pilot/report-workspace.tsx",
  ])
    assert.match(readFileSync(file, "utf8"), /compressScreenshot\(/, file);
  for (const file of ["src/app/weekly/actions.ts", "src/app/pilot/actions.ts"])
    assert.match(readFileSync(file, "utf8"), /screenshotPolicyError\(/, file);
});
