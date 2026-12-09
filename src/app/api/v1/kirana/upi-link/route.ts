import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { db } from "@/lib/db"
import { generateUPILink, generateTransactionId, validateUpiVpa } from "@/lib/kirana-upi"
import { z } from "zod"

// ─── POST /api/v1/kirana/upi-link ─────────────────────────────────────────────
// Generate a UPI collection deep-link for a customer to pay the store.
// Body: { amount, description?, transactionId? }
//
// Uses the tenant's StoreDirectory.upiVpa + upiName as the payee. If no VPA is
// configured, returns 400 with an actionable error.
const schema = z.object({
  amount: z.number().positive(),
  description: z.string().max(80).optional(),
  transactionId: z.string().max(35).optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const body = await req.json().catch(() => ({}))
  const parsed = schema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  const storeDir = await db.storeDirectory.findUnique({
    where: { tenantId: ctx.tenant.id },
    select: { upiVpa: true, upiName: true, name: true },
  })

  const vpa = storeDir?.upiVpa
  if (!vpa || !validateUpiVpa(vpa)) {
    return errorResponse(
      "Store UPI VPA is not configured. Update your store directory first.",
      400
    )
  }

  const payeeName = storeDir?.upiName || storeDir?.name || ctx.tenant.name
  const transactionId = parsed.data.transactionId || generateTransactionId()

  const upiLink = generateUPILink({
    vpa,
    name: payeeName,
    amount: parsed.data.amount,
    description: parsed.data.description,
    transactionId,
  })

  // qrValue is the same string as upiLink — most UPI QR generators accept the
  // upi:// URL as the QR payload.
  return json({ upiLink, qrValue: upiLink, transactionId })
}
