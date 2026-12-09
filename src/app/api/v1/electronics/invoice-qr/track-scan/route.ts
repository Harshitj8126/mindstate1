import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse } from "@/lib/api-helpers"
import { trackScan } from "@/lib/elec-erp/invoice-qr-service"
export const runtime = "nodejs"

const schema = z.object({
  qrToken: z.string().min(1, "qrToken is required"),
})

// ─── POST /api/v1/electronics/invoice-qr/track-scan ──────────────────────────
// PUBLIC — no auth (customer-facing web app). Increments scanCount.
export async function POST(req: NextRequest) {
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const updated = await trackScan(parsed.data.qrToken)
    if (!updated) return errorResponse("QR code not found", 404)
    return json({ qr: updated })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to track scan", 422)
  }
}
