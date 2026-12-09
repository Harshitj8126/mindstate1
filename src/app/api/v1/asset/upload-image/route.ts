import { NextRequest, NextResponse } from "next/server"
import * as fs from "fs/promises"
import * as path from "path"
import sharp from "sharp"
import { getAuthContext, errorResponse } from "@/lib/api-helpers"

export const runtime = "nodejs"
export const maxDuration = 60

// ─── POST /api/v1/asset/upload-image ────────────────────────────────────────
//
// Uploads an image for an ASSET listing, storefront, or kirana inventory item.
// Saves to upload/images/ and creates 2 optimized derivatives via sharp:
//   - thumb: 200×200 (JPEG quality 80) — for dashboard list views
//   - full:  max 800px width (JPEG quality 85) — for storefront + WhatsApp
//
// Returns { url, thumbUrl, fullUrl } — the frontend uses the appropriate size.
// Images are served by the existing /upload/[...path] static file route.

const ACCEPTED_IMAGE_TYPES = new Set(["jpg", "jpeg", "png", "gif", "webp"])
const MAX_IMAGE_SIZE = 10 * 1024 * 1024 // 10 MB

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  try {
    const formData = await req.formData()
    const file = formData.get("file") as File | null
    if (!file) return errorResponse("No file provided", 422)

    if (file.size > MAX_IMAGE_SIZE) {
      return errorResponse("Image too large. Maximum 10 MB.", 413)
    }

    const originalName = (file.name || "image").toLowerCase()
    const ext = originalName.split(".").pop() || ""
    if (!ACCEPTED_IMAGE_TYPES.has(ext)) {
      return errorResponse(`Unsupported image type: .${ext}. Accepted: jpg, jpeg, png, gif, webp`, 422)
    }

    // Generate a unique base filename (no extension — sharp adds it)
    const baseName = `asset_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`
    const uploadDir = path.join(process.cwd(), "upload", "images")
    await fs.mkdir(uploadDir, { recursive: true })

    // Read the file buffer
    const arrayBuffer = await file.arrayBuffer()
    const buffer = Buffer.from(arrayBuffer)

    // Save the original file
    const originalFilename = `${baseName}_original.${ext}`
    const originalPath = path.join(uploadDir, originalFilename)
    await fs.writeFile(originalPath, buffer)

    // Create optimized derivatives using sharp
    const thumbFilename = `${baseName}_thumb.jpg`
    const fullFilename = `${baseName}_full.jpg`
    const thumbPath = path.join(uploadDir, thumbFilename)
    const fullPath = path.join(uploadDir, fullFilename)

    try {
      // Thumb: 200×200, JPEG quality 80
      await sharp(buffer)
        .resize(200, 200, { fit: "cover", position: "center" })
        .jpeg({ quality: 80 })
        .toFile(thumbPath)

      // Full: max 800px width, JPEG quality 85
      await sharp(buffer)
        .resize(800, null, { fit: "inside", withoutEnlargement: true })
        .jpeg({ quality: 85 })
        .toFile(fullPath)
    } catch (sharpErr) {
      console.error("[asset/upload-image] Sharp optimization failed (saving original only):", sharpErr)
      // If sharp fails, use the original as both thumb + full
      await fs.copyFile(originalPath, thumbPath).catch(() => {})
      await fs.copyFile(originalPath, fullPath).catch(() => {})
    }

    // Return all URLs
    const url = `/upload/images/${originalFilename}`
    const thumbUrl = `/upload/images/${thumbFilename}`
    const fullUrl = `/upload/images/${fullFilename}`

    console.log(`[asset/upload-image] Saved ${baseName} (original: ${file.size} bytes, thumb: 200×200, full: 800px) for tenant ${ctx.tenant.id}`)

    return NextResponse.json({
      success: true,
      url,
      thumbUrl,
      fullUrl,
      filename: originalFilename,
      size: file.size,
    })
  } catch (err: any) {
    console.error("[asset/upload-image] Error:", err)
    return errorResponse(err?.message || "Upload failed", 500)
  }
}
