import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { adjustStock } from "@/lib/kirana-inventory"
import type { StockMovementType } from "@/lib/kirana-stock-ledger"
import { z } from "zod"

// ─── POST /api/v1/kirana/products/[id]/adjust-stock ──────────────────────────
// Atomically adjust a product's stock by `delta` (positive = stock in, negative
// = stock out) AND write a StockMovement audit row capturing the before/after
// snapshot. The two operations are wrapped in db.$transaction so the audit trail
// is always consistent with the inventory mutation.
//
// Use this INSTEAD of `PUT /api/v1/kirana/products/[id]` for any stock change
// that should leave an audit trail. The product PUT silently overwrites
// quantityInStock and breaks reconcileInventory().
//
// Body: { delta: number, type: "ADJUSTMENT"|"DAMAGE"|"WASTAGE"|"INITIAL"|"TRANSFER", reason?: string }
const ALLOWED_TYPES: StockMovementType[] = ["ADJUSTMENT", "DAMAGE", "WASTAGE", "INITIAL", "TRANSFER"]

const adjustSchema = z.object({
  delta: z.number().refine((n) => n !== 0, { message: "delta must be non-zero" }),
  type: z.enum(["ADJUSTMENT", "DAMAGE", "WASTAGE", "INITIAL", "TRANSFER"]),
  reason: z.string().max(500).optional(),
})

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  const body = await req.json().catch(() => ({}))
  const parsed = adjustSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  // Double-check the type is allowed (defense-in-depth — Zod enum already covers
  // this, but the lib's allow-list is the source of truth).
  if (!ALLOWED_TYPES.includes(parsed.data.type)) {
    return errorResponse(
      `Invalid movement type "${parsed.data.type}". Allowed: ${ALLOWED_TYPES.join(", ")}`,
      422
    )
  }

  try {
    const result = await adjustStock(
      ctx.tenant.id,
      id,
      parsed.data.delta,
      parsed.data.type,
      parsed.data.reason,
      ctx.user.id
    )

    await logEvent({
      tenantId: ctx.tenant.id,
      eventType: "session_started",
      properties: {
        action: "kirana_stock_adjusted",
        productId: id,
        type: parsed.data.type,
        delta: parsed.data.delta,
        previousStock: result.previousStock,
        newStock: result.newStock,
        stockMovementId: result.stockMovementId,
      },
    }).catch(() => {})

    return json({ ...result }, 201)
  } catch (err: any) {
    const msg = err?.message || "Failed to adjust stock"
    // Distinguish "not found" (404) from other validation errors (400).
    if (/not found|does not belong/i.test(msg)) return errorResponse(msg, 404)
    return errorResponse(msg, 400)
  }
}
