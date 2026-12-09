import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { generateQrForSale } from "@/lib/elec-erp/invoice-qr-service"
export const runtime = "nodejs"

const schema = z.object({
  saleId: z.string().min(1, "saleId is required"),
})

// ─── POST /api/v1/electronics/invoice-qr/generate ────────────────────────────
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const qr = await generateQrForSale(ctx.tenant.id, parsed.data.saleId)
    return json({ qr }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to generate invoice QR", 422)
  }
}
