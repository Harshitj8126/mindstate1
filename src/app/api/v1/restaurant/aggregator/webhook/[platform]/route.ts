import { NextRequest, NextResponse } from "next/server"
import { json, errorResponse } from "@/lib/api-helpers"
import {
  ingestAggregatorOrder,
  resolveTenantByAggregatorRestaurantId,
  verifyAggregatorWebhookSignature,
} from "@/lib/restaurant-erp/aggregator-service"
import type { AggregatorPlatform } from "@/lib/restaurant-erp/order-service"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 30

// ─── POST /api/v1/restaurant/aggregator/webhook/[platform] ──────────────────
// Wave 5 (REST-GAP-W5) — webhook signature verification + tenant resolution.
//
// NOT auth-gated — instead, the route:
//   1. Reads the raw request body (for HMAC verification).
//   2. Parses the canonical AggregatorOrderPayload, extracting the
//      `restaurant_id` field (the aggregator's identifier for this restaurant
//      on their platform — Zomato calls it restaurant_id, Swiggy calls it
//      restaurant_id too; both platforms include it in the webhook payload).
//   3. Resolves the tenant from (platform + restaurant_id) via
//      resolveTenantByAggregatorRestaurantId — scanning tenant.gstConfigJson
//      .aggregatorCredentials[platform].restaurantIdOnPlatform. If no match,
//      return 404. If multiple matches, pick the first + log a warning.
//   4. Verifies the webhook signature using the platform-specific header
//      (X-Zomato-Signature for zomato, X-Swiggy-Signature for swiggy, etc.)
//      + the tenant's stored webhookSecret. If signature doesn't match,
//      return 401. If credentials aren't configured (no webhookSecret),
//      accept the webhook but log a warning (dev/testing mode).
//   5. Calls ingestAggregatorOrder with the resolved tenantId.
//
// The platform is in the URL path; the payload is the canonical
// AggregatorOrderPayload shape (each platform's adapter normalizes upstream
// to this shape before POSTing here).
const webhookItemSchema = z.object({
  name: z.string().min(1),
  sku: z.string().optional(),
  quantity: z.number().min(1),
  unitPrice: z.number().min(0),
  modifiers: z
    .array(z.object({ name: z.string(), priceDelta: z.number() }))
    .optional(),
})

const webhookSchema = z.object({
  aggregatorOrderId: z.string().min(1),
  customerName: z.string().optional(),
  customerPhone: z.string().optional(),
  customerEmail: z.string().optional(),
  items: z.array(webhookItemSchema).min(1),
  aggregatorTotal: z.number().optional(),
  aggregatorGstAmount: z.number().optional(),
  discountAmount: z.number().optional(),
  deliveryAddress: z.string().optional(),
  placedAt: z.string().optional(),
  brandId: z.string().optional(),
  branchId: z.string().optional(),
  commissionPct: z.number().min(0).max(100).optional(),
  notes: z.string().optional(),
  // The aggregator's identifier for this restaurant on their platform. Used
  // for tenant resolution (NOT body.tenantId — that was a security gap).
  restaurant_id: z.string().optional(),
  restaurantId: z.string().optional(),
})

/** Map platform → signature header name. Zomato and Swiggy each use a
 *  platform-specific header (X-Zomato-Signature / X-Swiggy-Signature) per
 *  their webhook documentation. magicpin + own use the same pattern
 *  (X-Magicpin-Signature / X-Own-Signature). */
const SIGNATURE_HEADER_BY_PLATFORM: Record<AggregatorPlatform, string> = {
  zomato: "x-zomato-signature",
  swiggy: "x-swiggy-signature",
  magicpin: "x-magicpin-signature",
  own: "x-own-signature",
}

export async function POST(
  req: NextRequest,
  ctxUrl: { params: Promise<{ platform: string }> },
) {
  const { platform: platformRaw } = await ctxUrl.params
  const validPlatforms: AggregatorPlatform[] = [
    "zomato",
    "swiggy",
    "magicpin",
    "own",
  ]
  if (!validPlatforms.includes(platformRaw as AggregatorPlatform)) {
    return errorResponse(`Unknown platform: ${platformRaw}`, 400)
  }
  const platform = platformRaw as AggregatorPlatform

  // ── Read the raw body (for HMAC verification) ────────────────────────────
  const rawBody = await req.text()

  // Parse the JSON body for the payload (after capturing the raw text for
  // signature verification).
  let parsedBody: any
  try {
    parsedBody = rawBody ? JSON.parse(rawBody) : {}
  } catch {
    return errorResponse("Invalid JSON body", 422)
  }

  const parsed = webhookSchema.safeParse(parsedBody)
  if (!parsed.success) {
    return errorResponse(
      parsed.error.issues[0]?.message || "Invalid payload",
      422,
    )
  }
  const payload = parsed.data

  // ── Tenant resolution: prefer payload.restaurant_id over body.tenantId ─
  const restaurantIdOnPlatform =
    payload.restaurant_id || payload.restaurantId || ""
  let resolvedTenantId: string | null = null

  if (restaurantIdOnPlatform) {
    const resolution = await resolveTenantByAggregatorRestaurantId(
      platform,
      restaurantIdOnPlatform,
    )
    resolvedTenantId = resolution.tenantId
    if (!resolvedTenantId) {
      return errorResponse(
        `No tenant found for platform=${platform} restaurantId=${restaurantIdOnPlatform}`,
        404,
      )
    }
  } else if ((parsedBody as any).tenantId) {
    // Backwards-compat: fall back to body.tenantId ONLY when no
    // restaurant_id is provided. This path is deprecated — log a warning.
    console.warn(
      `[aggregator-webhook] Falling back to body.tenantId — restaurant_id missing from payload. Please configure platform-side webhook to send restaurant_id.`,
    )
    resolvedTenantId = (parsedBody as any).tenantId
  } else {
    return errorResponse(
      "Cannot resolve tenant — payload must include restaurant_id (or body.tenantId as legacy fallback)",
      422,
    )
  }

  // ── Webhook signature verification ──────────────────────────────────────
  const signatureHeader = SIGNATURE_HEADER_BY_PLATFORM[platform]
  const signature = req.headers.get(signatureHeader) || ""
  const verification = await verifyAggregatorWebhookSignature(
    resolvedTenantId,
    platform,
    rawBody,
    signature,
  )
  if (!verification.verified) {
    return errorResponse(
      `Webhook signature verification failed: ${verification.reason || "signature mismatch"}`,
      401,
    )
  }

  // Build the response payload — strip the tenant-resolution fields before
  // passing to ingestAggregatorOrder.
  const { restaurant_id, restaurantId, tenantId, ...orderPayload } = payload as any

  const result = await ingestAggregatorOrder(
    resolvedTenantId,
    platform,
    orderPayload,
  )
  if (!result.success) {
    return errorResponse(result.error, 400)
  }

  // Surface the verification warning (if credentials not configured) in the
  // response so the operator can see it.
  const responsePayload: any = {
    ...result.data,
    tenantId: resolvedTenantId,
    webhookVerification: {
      verified: verification.verified,
      unverified: Boolean(verification.unverified),
      secretConfigured: Boolean(verification.secretConfigured),
      ...(verification.reason ? { warning: verification.reason } : {}),
    },
  }
  return NextResponse.json(responsePayload, { status: 201 })
}
