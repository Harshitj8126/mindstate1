import { NextRequest } from "next/server"
import { z } from "zod"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { purchaseAddOn, ADDON_PRICES, type Phase9Metric } from "@/lib/usage-service-v2"

export const runtime = "nodejs"
export const maxDuration = 30

// POST /api/v1/admin/billing/add-on
// Owner-only. Purchases additional capacity (seats, AI usage, broadcasts,
// or channels) without a full plan upgrade. Body:
//   { metric: "team_seats"|"ai_usage"|"broadcasts"|"connected_channels",
//     quantity: number, unitPriceInr?: number, notes?: string }
//
// Records an AddOnPurchase (the receipt) + creates a UsageAllowanceOverride
// (the actual limit increment). The override is permanent for seats/channels
// and expires at end-of-month for AI usage/broadcasts (one-shot top-ups).
//
// Pricing defaults are in src/lib/usage-service-v2.ts:ADDON_PRICES. The
// route accepts an optional `unitPriceInr` so the founder can adjust pricing
// without a code change (the metering + enforcement is built regardless).
//
// Phase 9 spec #6 — "a working path for a business to purchase additional
// capacity" — this is that path. The route returns the new effective limit
// so the admin UI can immediately reflect the new allowance.

const bodySchema = z.object({
  metric: z.enum(["team_seats", "ai_usage", "broadcasts", "connected_channels"]),
  quantity: z.number().int().positive(),
  unitPriceInr: z.number().positive().optional(),
  notes: z.string().max(500).optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.user.role !== "owner") {
    return errorResponse("Only the owner can purchase add-ons", 403)
  }
  const body = await req.json().catch(() => ({}))
  const parsed = bodySchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }
  const { metric, quantity, unitPriceInr, notes } = parsed.data
  const price = ADDON_PRICES[metric as Phase9Metric]
  if (!price) return errorResponse("Invalid add-on metric", 422)
  try {
    const result = await purchaseAddOn({
      tenantId: ctx.tenant.id,
      metric: metric as Phase9Metric,
      quantity,
      unitPriceInr,
      notes,
    })
    await logEvent({
      tenantId: ctx.tenant.id,
      eventType: "addon_purchased",
      properties: {
        metric, quantity, amountInr: result.purchase.amountInr,
        appliesToMonthKey: result.purchase.appliesToMonthKey,
        newEffectiveLimit: result.newEffectiveLimit,
      },
    }).catch(() => {})
    return json({
      success: true,
      ...result,
      pricePerUnit: unitPriceInr ?? price.unitPriceInr,
      unitLabel: price.unitLabel,
    })
  } catch (e: any) {
    return errorResponse(e.message || "Failed to purchase add-on", 400)
  }
}

// GET /api/v1/admin/billing/add-on — returns the available add-ons + their
// prices, so the admin UI can render the purchase buttons without hard-
// coding prices.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.user.role !== "owner") {
    return errorResponse("Only the owner can view add-on prices", 403)
  }
  return json({
    addons: Object.entries(ADDON_PRICES).map(([metric, price]) => ({
      metric: metric as Phase9Metric,
      unitPriceInr: price.unitPriceInr,
      unitLabel: price.unitLabel,
    })),
  })
}
