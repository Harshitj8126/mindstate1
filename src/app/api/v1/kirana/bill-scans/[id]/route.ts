import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { db } from "@/lib/db"

// ─── GET /api/v1/kirana/bill-scans/[id] ──────────────────────────────────────
// Returns the full BillScan row (image-OCR record) with parsed items + indexed
// product ids. For the supplier Bill accounting model see
// /api/v1/kirana/bills/[id].
export async function GET(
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

  let parsedItems: unknown[] = []
  try {
    parsedItems = JSON.parse(billScan.extractedItems || "[]")
  } catch {
    parsedItems = []
  }

  let indexedProductIds: string[] = []
  try {
    indexedProductIds = billScan.indexedProductIds ? JSON.parse(billScan.indexedProductIds) : []
  } catch {
    indexedProductIds = []
  }

  return json({
    billScan: {
      ...billScan,
      parsedItems,
      indexedProductIds,
    },
  })
}
