import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { generateEInvoice } from "@/lib/elec-erp/gst-billing-service"
import { db } from "@/lib/db"
export const runtime = "nodejs"

// ─── POST /api/v1/electronics/sales/[id]/e-invoice ──────────────────────────
// generateEInvoice — uses the sale's universalInvoiceId; returns the IRN/QR
// (Phase 2 partner wiring is stubbed in the service).
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    const sale = await db.elecSale.findFirst({
      where: { id, tenantId: ctx.tenant.id },
      select: { id: true, universalInvoiceId: true },
    })
    if (!sale) return errorResponse("Sale not found", 404)
    if (!sale.universalInvoiceId) return errorResponse("Sale has no invoice — create one first", 400)
    const result = await generateEInvoice(ctx.tenant.id, sale.universalInvoiceId)
    return json(result)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to generate e-invoice", 422)
  }
}
