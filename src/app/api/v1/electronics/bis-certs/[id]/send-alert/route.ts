import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { sendExpiryAlert } from "@/lib/elec-erp/bis-cert-service"
export const runtime = "nodejs"

const schema = z.object({
  daysBefore: z.number().int().min(1).max(365),
})

// ─── POST /api/v1/electronics/bis-certs/[id]/send-alert ──────────────────────
// MOCK: send a WhatsApp/email BIS cert expiry alert to the owner. Stamps
// expiryAlertSentAt + (if daysBefore=90) expiryAlert90SentAt / (if 30)
// expiryAlert30SentAt.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  let body: any; try { body = await req.json() } catch { body = {} }
  const parsed = schema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const result = await sendExpiryAlert(ctx.tenant.id, id, parsed.data.daysBefore)
    return json({ result })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to send expiry alert", 422)
  }
}
