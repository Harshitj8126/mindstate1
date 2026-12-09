import { NextRequest, NextResponse } from "next/server"
import { processPaymentWebhook } from "@/lib/coaching-erp/fee-extension-service"

// ─── POST /api/v1/coaching/fees/razorpay-webhook ────────────────────────────
// NO auth — verifies Razorpay signature directly via razorpay-service.
// Returns 200 on success, 400 on signature/payload validation failure.
export async function POST(req: NextRequest) {
  // Razorpay sends the raw body + X-Razorpay-Signature header
  const rawBody = await req.text()
  const signature = req.headers.get("x-razorpay-signature") || ""

  // Extract tenantId from the payload if present (notes.tenantId) — Razorpay
  // webhook payloads include custom notes we set when creating the order.
  // For now we resolve tenantId from the payload's notes.feeId → CoachingFeeRecord.
  let parsed: any
  try {
    parsed = JSON.parse(rawBody)
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload" }, { status: 400 })
  }

  const feeId = parsed?.payload?.payment?.entity?.notes?.feeId
  if (!feeId) {
    return NextResponse.json({ error: "Missing notes.feeId in payload" }, { status: 400 })
  }

  // Resolve tenantId via feeId (webhook is unauthenticated)
  const { db } = await import("@/lib/db")
  const fee = await db.coachingFeeRecord.findUnique({ where: { id: feeId }, select: { tenantId: true } })
  if (!fee) {
    return NextResponse.json({ error: "Fee not found" }, { status: 404 })
  }

  const result = await processPaymentWebhook(fee.tenantId, rawBody, signature)
  return NextResponse.json(result, { status: result.status })
}
