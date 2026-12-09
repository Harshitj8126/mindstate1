import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { uploadWarrantyCard, getWarrantyCards } from "@/lib/elec-erp/warranty-card-service"
export const runtime = "nodejs"

// ─── POST /api/v1/electronics/warranty-cards ────────────────────────────────
// multipart: image file + fields. Phase 1 supports a JSON body too (with an
// already-uploaded imageUrl) since multipart parsing is handled by the
// universal upload endpoint. We accept both shapes:
//   - JSON body: { saleId?, serialId?, productId?, customerPhone?, customerName?, imageUrl }
//   - multipart: the image file is read into a buffer + base64-encoded as
//     imageUrl (Phase 2 will upload to OSS in a single step).
const uploadSchema = z.object({
  saleId: z.string().optional().nullable(),
  serialId: z.string().optional().nullable(),
  productId: z.string().optional().nullable(),
  customerPhone: z.string().optional().nullable(),
  customerName: z.string().optional().nullable(),
  imageUrl: z.string().min(1, "imageUrl is required"),
  uploadedBy: z.string().optional().nullable(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const contentType = req.headers.get("content-type") || ""
  let body: any
  try {
    if (contentType.includes("multipart/form-data")) {
      const form = await req.formData()
      const file = form.get("file") || form.get("image")
      const fields: any = {}
      for (const key of ["saleId", "serialId", "productId", "customerPhone", "customerName", "imageUrl", "uploadedBy"]) {
        const val = form.get(key)
        if (val !== null) fields[key] = String(val)
      }
      if (file && file instanceof File) {
        // Inline base64 data URL — Phase 2 will upload to OSS.
        const buf = Buffer.from(await file.arrayBuffer())
        fields.imageUrl = `data:${file.type || "image/jpeg"};base64,${buf.toString("base64")}`
      }
      body = fields
    } else {
      body = await req.json()
    }
  } catch {
    return errorResponse("Invalid request body", 422)
  }
  const parsed = uploadSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const card = await uploadWarrantyCard(ctx.tenant.id, {
      saleId: parsed.data.saleId,
      serialId: parsed.data.serialId,
      productId: parsed.data.productId,
      customerPhone: parsed.data.customerPhone,
      customerName: parsed.data.customerName,
      imageUrl: parsed.data.imageUrl,
      uploadedBy: parsed.data.uploadedBy ?? ctx.user.id,
    })
    return json({ card }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to upload warranty card", 422)
  }
}

// ─── GET /api/v1/electronics/warranty-cards ─────────────────────────────────
// list (filter: saleId, serialNumber, customerPhone, provider, dateRange, page, pageSize)
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const sp = req.nextUrl.searchParams
  const page = parseInt(sp.get("page") || "1", 10) || 1
  const pageSize = parseInt(sp.get("pageSize") || "20", 10) || 20
  const dateFrom = sp.get("dateFrom")
  const dateTo = sp.get("dateTo")
  try {
    const result = await getWarrantyCards(ctx.tenant.id, {
      saleId: sp.get("saleId") || undefined,
      serialNumber: sp.get("serialNumber") || undefined,
      customerPhone: sp.get("customerPhone") || undefined,
      provider: sp.get("provider") || undefined,
      dateRange: (dateFrom || dateTo)
        ? { from: dateFrom ? new Date(dateFrom) : undefined, to: dateTo ? new Date(dateTo) : undefined }
        : undefined,
      page,
      pageSize,
    })
    return json(result)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to list warranty cards", 422)
  }
}
