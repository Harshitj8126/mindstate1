import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { db } from "@/lib/db"

// ─── GET /api/v1/kirana/purchases/[id] ────────────────────────────────────────
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  const purchase = await db.purchaseRecord.findFirst({
    where: { id, tenantId: ctx.tenant.id },
    include: {
      supplier: {
        select: {
          id: true,
          businessName: true,
          contactPersonName: true,
          contactNo: true,
          gstNo: true,
        },
      },
    },
  })
  if (!purchase) return errorResponse("Purchase not found", 404)

  let parsedItems: unknown[] = []
  try {
    parsedItems = JSON.parse(purchase.items || "[]")
  } catch {
    parsedItems = []
  }

  return json({ purchase: { ...purchase, parsedItems } })
}
