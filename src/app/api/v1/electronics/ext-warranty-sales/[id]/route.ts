import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/ext-warranty-sales/[id] ──────────────────────────
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    const sale = await db.elecExtWarrantySale.findFirst({
      where: { id, tenantId: ctx.tenant.id },
      include: {
        partner: { select: { id: true, partnerCode: true, partnerName: true, commissionPct: true } },
        sale: { select: { id: true, invoiceNumber: true, saleDate: true, customerName: true, customerPhone: true } },
      },
    })
    if (!sale) return errorResponse("Warranty sale not found", 404)
    return json({ warrantySale: sale })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch warranty sale", 422)
  }
}
