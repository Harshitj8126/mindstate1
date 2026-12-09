import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { db } from "@/lib/db"
import { addScannedProductsToInventory, type ScannedItemInput } from "@/lib/kirana-inventory"
import { z } from "zod"

// ─── POST /api/v1/kirana/bills/[id]/confirm ───────────────────────────────────
// Confirm a needs_review bill scan with (possibly edited) items. The owner has
// reviewed the VLM's extraction, corrected names/quantities/prices if needed,
// and now wants the items pushed into inventory.
//
// Body: { items: [{name, brand?, quantity, unit, unit_price, total_price, mrp?,
//                  gst_rate?, hsnCode?, packSize?}] }
const itemSchema = z.object({
  name: z.string().min(1).max(200),
  brand: z.string().max(120).optional(),
  quantity: z.number().positive(),
  unit: z.string().min(1).max(40),
  unit_price: z.number().nonnegative(),
  total_price: z.number().nonnegative(),
  mrp: z.number().nonnegative().optional(),
  gst_rate: z.number().nonnegative().optional(),
  hsnCode: z.string().max(20).optional(),
  packSize: z.string().max(40).optional(),
})

const confirmSchema = z.object({
  items: z.array(itemSchema).min(1).max(200),
})

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  const billScan = await db.billScan.findFirst({
    where: { id, tenantId: ctx.tenant.id },
  })
  if (!billScan) return errorResponse("Bill scan not found", 404)
  if (billScan.status !== "needs_review") {
    return errorResponse(
      `Bill scan is in status '${billScan.status}', only 'needs_review' bills can be confirmed`,
      409
    )
  }

  const body = await req.json().catch(() => ({}))
  const parsed = confirmSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  try {
    const upsertResult = await addScannedProductsToInventory(
      ctx.tenant.id,
      id,
      parsed.data.items as ScannedItemInput[]
    )

    const indexedProductIds = [...upsertResult.created, ...upsertResult.updated]
    await db.billScan.update({
      where: { id },
      data: {
        extractedItems: JSON.stringify(parsed.data.items),
        status: "indexed",
        confidence: "high",
        indexedProductIds: JSON.stringify(indexedProductIds),
      },
    })

    await logEvent({
      tenantId: ctx.tenant.id,
      eventType: "session_started",
      properties: {
        action: "bill_scan_confirmed",
        billScanId: id,
        productsCreated: upsertResult.created.length,
        productsUpdated: upsertResult.updated.length,
        productsSkipped: upsertResult.skipped.length,
      },
    }).catch(() => {})

    return json({ confirmed: true, upsertResult, indexedProductIds })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to confirm bill scan", 500)
  }
}
