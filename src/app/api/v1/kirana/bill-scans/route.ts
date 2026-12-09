import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { db } from "@/lib/db"
import { preprocessBillImage } from "@/lib/kirana-image-preprocessor"
import { extractBillItems } from "@/lib/kirana-bill-vision"
import { addScannedProductsToInventory } from "@/lib/kirana-inventory"
import * as fs from "fs/promises"
import * as path from "path"

// ─── POST /api/v1/kirana/bill-scans ──────────────────────────────────────────
// Upload a supplier bill IMAGE for VLM OCR + automatic inventory indexing. The
// image is:
//   1. Saved to /home/z/my-project/upload/bills/{cuid}.jpg
//   2. A BillScan row is created with status="processing"
//   3. The image is pre-processed (sharp: resize to ≤1600px, JPEG q=70)
//   4. The Z.AI glm-4v VLM extracts structured items
//   5. The BillScan row is updated with extracted items + confidence + status
//      - If confidence="low" → status="needs_review" (manual correction needed)
//      - Otherwise → addScannedProductsToInventory + status="indexed"
//
// NOTE: This route handles BillScan (image-OCR) rows. For the Bill accounting
// model (supplier invoice booking with GST split + payment tracking) see
// /api/v1/kirana/bills — these are different concepts.
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  let formData: FormData
  try {
    formData = await req.formData()
  } catch {
    return errorResponse("Expected multipart/form-data with a 'file' field", 400)
  }

  const file = formData.get("file")
  if (!(file instanceof File)) {
    return errorResponse("Missing 'file' field in multipart form data", 400)
  }
  if (file.size === 0) {
    return errorResponse("Uploaded file is empty", 400)
  }
  // 25 MB safety cap (VLM input + memory)
  if (file.size > 25 * 1024 * 1024) {
    return errorResponse("File too large (max 25 MB)", 413)
  }

  const buf = Buffer.from(await file.arrayBuffer())
  const billScanId = `bill_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`

  const uploadDir = path.join(process.cwd(), "upload", "bills")
  await fs.mkdir(uploadDir, { recursive: true })
  const filePath = path.join(uploadDir, `${billScanId}.jpg`)
  await fs.writeFile(filePath, buf)

  // Create the BillScan row in "processing" state
  const billScan = await db.billScan.create({
    data: {
      id: billScanId,
      tenantId: ctx.tenant.id,
      imagePath: filePath,
      originalFilename: file.name || `${billScanId}.jpg`,
      extractedItems: "[]",
      status: "processing",
    },
  })

  // Fire the OCR + extraction pipeline. Errors are captured into the BillScan row
  // (status="failed") so the caller can poll the GET endpoint to see the result.
  ;(async () => {
    try {
      const preferredLocale = (formData.get("preferredLanguage") as string) || undefined

      const preprocessed = await preprocessBillImage(buf)
      const extracted = await extractBillItems(
        preprocessed.buffer,
        preprocessed.mime,
        preferredLocale
      )

      const newStatus = extracted.confidence === "low" ? "needs_review" : "indexed"

      let indexedProductIds: string[] | null = null
      if (extracted.confidence !== "low" && extracted.items.length > 0) {
        const upsertResult = await addScannedProductsToInventory(
          ctx.tenant.id,
          billScanId,
          extracted.items.map((i) => ({
            name: i.name,
            brand: i.brand,
            quantity: i.quantity,
            unit: i.unit,
            unit_price: i.unit_price,
            total_price: i.total_price,
            mrp: i.mrp,
            gst_rate: i.gst_rate,
          }))
        )
        indexedProductIds = [...upsertResult.created, ...upsertResult.updated]
      }

      await db.billScan.update({
        where: { id: billScanId },
        data: {
          detectedLanguage: extracted.detectedLanguage || null,
          supplier: extracted.supplier || null,
          invoiceNumber: extracted.invoiceNumber || null,
          invoiceDate: extracted.invoiceDate || null,
          extractedItems: JSON.stringify(extracted.items),
          subtotal: extracted.subtotal,
          taxAmount: extracted.tax_amount,
          grandTotal: extracted.grand_total,
          confidence: extracted.confidence,
          extractionNotes: extracted.extraction_notes || null,
          processingTimeMs: extracted.processing_time_ms,
          status: newStatus,
          indexedProductIds: indexedProductIds ? JSON.stringify(indexedProductIds) : null,
        },
      })
    } catch (err: any) {
      console.error("[kirana/bill-scans] extraction pipeline failed:", err)
      await db.billScan
        .update({
          where: { id: billScanId },
          data: {
            status: "failed",
            errorMessage: err?.message ?? "Unknown extraction error",
          },
        })
        .catch(() => {})
    }
  })()

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "session_started",
    properties: { action: "bill_scan_uploaded", billScanId, fileName: file.name },
  }).catch(() => {})

  return json({ billScan }, 202)
}

// ─── GET /api/v1/kirana/bill-scans?status=&limit= ────────────────────────────
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const status = req.nextUrl.searchParams.get("status") || undefined
  const limit = Math.min(100, Math.max(1, Number(req.nextUrl.searchParams.get("limit") || 50)))
  const offset = Math.max(0, Number(req.nextUrl.searchParams.get("offset") || 0))

  const where: { tenantId: string; status?: string } = { tenantId: ctx.tenant.id }
  if (status) where.status = status

  const [billScans, total] = await Promise.all([
    db.billScan.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: limit,
      skip: offset,
      select: {
        id: true,
        originalFilename: true,
        supplier: true,
        invoiceNumber: true,
        invoiceDate: true,
        subtotal: true,
        taxAmount: true,
        grandTotal: true,
        confidence: true,
        status: true,
        errorMessage: true,
        createdAt: true,
        updatedAt: true,
      },
    }),
    db.billScan.count({ where }),
  ])

  return json({ billScans, total, limit, offset })
}
