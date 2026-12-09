// src/app/api/v1/coaching/live-classes/[id]/jitsi-webhook/route.ts
//
// Phase 4 — Coaching ERP Moat + Scale
// POST /api/v1/coaching/live-classes/[id]/jitsi-webhook
// PUBLIC route — NO auth (Jitsi server can't authenticate as a user).
// Verifies HMAC-SHA256 signature via JITSI_WEBHOOK_SECRET env var (default "dev_secret").
// body: { event, data?, recordingUrl?, status? }
//
// Per audit fix COACHING-ERP-AUDIT-FIXES-LIB-20261012: read the raw body via
// `await req.text()` (NOT `await req.json()`) so the HMAC signature is
// computed over the exact bytes the Jitsi server signed. Production Jitsi
// servers sign the raw HTTP body string, not the JSON.stringify(parsed) version.

import { NextRequest } from "next/server"
import { json, errorResponse } from "@/lib/api-helpers"
import { processJitsiWebhook } from "@/lib/coaching-erp/live-class-service"

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  // The tenantId is in the URL path or in the payload — for this route we
  // expect the caller to include it in the body or query. The route is
  // public (no auth), so we accept the tenantId from the query/body.
  const tenantId = req.nextUrl.searchParams.get("tenantId") || id
  const signature = req.headers.get("x-jitsi-signature") || req.headers.get("x-webhook-signature") || ""
  // Read the RAW body string — HMAC must be verified over the exact bytes the
  // Jitsi server signed, not over a re-serialized JSON object.
  const rawBody = await req.text()
  try {
    const result = await processJitsiWebhook(tenantId, rawBody, signature)
    return json(result)
  } catch (e: any) {
    return errorResponse(e.message || "Webhook processing failed", 401)
  }
}
