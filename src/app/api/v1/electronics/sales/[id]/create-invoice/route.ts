import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { createSaleInvoice } from "@/lib/elec-erp/gst-billing-service"
export const runtime = "nodejs"

const schema = z.object({
  customerName: z.string().optional(), // pulled from sale if missing
  customerPhone: z.string().optional(),
  customerEmail: z.string().email().optional(),
  customerGstin: z.string().optional(),
  customerAddress: z.string().optional(),
  customerState: z.string().optional(),
  placeOfSupply: z.string().optional(),
  paymentMethod: z.string().optional(),
  splitPayments: z.any().optional(),
  invoiceDate: z.coerce.date().optional(),
  dueDate: z.coerce.date().optional().nullable(),
  notes: z.string().optional(),
})

// ─── POST /api/v1/electronics/sales/[id]/create-invoice ──────────────────────
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  let body: any = {}
  try { body = await req.json() } catch { /* body optional */ }
  const parsed = schema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const invoice = await createSaleInvoice(ctx.tenant.id, id, parsed.data)
    return json({ invoice }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to create sale invoice", 422)
  }
}
