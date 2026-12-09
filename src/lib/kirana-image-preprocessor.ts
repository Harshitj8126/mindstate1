// ─────────────────────────────────────────────────────────────────────────────
// Kirana vertical — Bill Image Pre-processor (Part 5: bharatshop port)
// ─────────────────────────────────────────────────────────────────────────────
// Pre-processes uploaded supplier-bill images before they're sent to the Z.AI
// glm-4v VLM. Resizes the largest dimension down to 1600px (preserving aspect
// ratio), re-encodes as JPEG quality 70 — small enough to keep VLM latency low
// while keeping text legible. Original bytes are never mutated; we return a new
// buffer so the caller can store both the original and the processed copy.
//
// Uses `sharp` (already in package.json deps). Falls back to returning the
// original buffer if sharp fails — the VLM can still attempt OCR on raw bytes.

import sharp from "sharp"

export interface PreprocessResult {
  buffer: Buffer
  mime: "image/jpeg"
  originalSize: number
  processedSize: number
  resized: boolean
}

const MAX_WIDTH = 1600
const JPEG_QUALITY = 70

/**
 * Resize an uploaded bill image so the longest edge is ≤ 1600px and re-encode
 * as JPEG q=70. Returns the original buffer untouched if sharp encounters any
 * error (e.g. corrupt input) so the caller can still try VLM OCR on raw bytes.
 */
export async function preprocessBillImage(buffer: Buffer): Promise<PreprocessResult> {
  const originalSize = buffer.length

  try {
    const meta = await sharp(buffer).metadata()
    const width = meta.width ?? 0
    const height = meta.height ?? 0
    const longestEdge = Math.max(width, height)

    // Skip resize if already small enough — just re-encode to JPEG.
    const needsResize = longestEdge > MAX_WIDTH

    const pipeline = sharp(buffer, { failOn: "truncated" })
      .rotate() // honour EXIF orientation
      .grayscale(false)

    const resized = needsResize
      ? pipeline.resize({
          width: MAX_WIDTH,
          height: MAX_WIDTH,
          fit: "inside",
          withoutEnlargement: true,
        })
      : pipeline

    const out = await resized
      .jpeg({ quality: JPEG_QUALITY, mozjpeg: true, chromaSubsampling: "4:2:0" })
      .toBuffer()

    return {
      buffer: out,
      mime: "image/jpeg",
      originalSize,
      processedSize: out.length,
      resized: needsResize,
    }
  } catch (err) {
    console.error("[kirana-image-preprocessor] sharp failed, returning original:", err)
    return {
      buffer,
      mime: "image/jpeg",
      originalSize,
      processedSize: originalSize,
      resized: false,
    }
  }
}
