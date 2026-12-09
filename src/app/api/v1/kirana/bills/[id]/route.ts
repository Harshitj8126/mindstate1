import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { db } from "@/lib/db"

// ─── GET /api/v1/kirana/bills/[id] ───────────────────────────────────────────
// Fetch a single Bill (supplier invoice) with its items parsed from the JSON
// column into an array. Includes the supplier linkage if present.
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  const bill = await db.bill.findFirst({
    where: { id, tenantId: ctx.tenant.id },
    include: {
      supplier: {
        select: {
          id: true,
          businessName: true,
          contactNo: true,
          state: true,
          outstandingBalance: true,
        },
      },
    },
  })
  if (!bill) return errorResponse("Bill not found", 404)

  // Parse the items JSON column into an array (defensive — handles malformed
  // JSON gracefully by returning an empty array).
  let parsedItems: unknown[] = []
  try {
    const parsed = JSON.parse(bill.items || "[]")
    parsedItems = Array.isArray(parsed) ? parsed : []
  } catch {
    parsedItems = []
  }

  return json({
    bill: {
      ...bill,
      parsedItems,
    },
  })
}
