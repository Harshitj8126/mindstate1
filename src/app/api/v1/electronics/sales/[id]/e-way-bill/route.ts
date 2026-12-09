import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { generateEWayBill } from "@/lib/elec-erp/gst-billing-service"
import { db } from "@/lib/db"
export const runtime = "nodejs"

const schema = z.object({
  transporterId: z.string().min(1, "transporterId is required"),
  vehicleNo: z.string().optional(),
  transportMode: z.string().optional(),
})

// ─── POST /api/v1/electronics/sales/[id]/e-way-bill ─────────────────────────
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const sale = await db.elecSale.findFirst({
      where: { id, tenantId: ctx.tenant.id },
      select: { id: true, universalInvoiceId: true },
    })
    if (!sale) return errorResponse("Sale not found", 404)
    if (!sale.universalInvoiceId) return errorResponse("Sale has no invoice — create one first", 400)
    const result = await generateEWayBill(ctx.tenant.id, sale.universalInvoiceId, {
      transporterId: parsed.data.transporterId,
      vehicleNo: parsed.data.vehicleNo,
      transportMode: parsed.data.transportMode,
    })
    return json(result)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to generate e-way bill", 422)
  }
}
