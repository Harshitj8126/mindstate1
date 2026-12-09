import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { createSupplier, getSuppliers, type SupplierInput } from "@/lib/kirana-supplier"
import { z } from "zod"

// ─── GET /api/v1/kirana/suppliers?search=&status= ─────────────────────────────
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const params = req.nextUrl.searchParams
  const search = params.get("search") || undefined
  const status = params.get("status") || undefined

  const suppliers = await getSuppliers(ctx.tenant.id, { search, status })
  return json({ suppliers, total: suppliers.length })
}

// ─── POST /api/v1/kirana/suppliers ────────────────────────────────────────────
const createSchema = z.object({
  businessName: z.string().min(1).max(200),
  contactPersonName: z.string().max(120).optional(),
  contactNo: z.string().max(20).optional(),
  email: z.string().email().optional(),
  physicalAddress: z.string().max(500).optional(),
  city: z.string().max(100).optional(),
  state: z.string().max(100).optional(),
  gstNo: z.string().max(20).optional(),
  supplierType: z.string().max(40).optional(),
  creditPeriod: z.number().int().min(0).optional(),
  notes: z.string().max(1000).optional(),
  supplierCode: z.string().max(60).optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const body = await req.json().catch(() => ({}))
  const parsed = createSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  try {
    const supplier = await createSupplier(ctx.tenant.id, parsed.data as SupplierInput)

    await logEvent({
      tenantId: ctx.tenant.id,
      eventType: "session_started",
      properties: { action: "kirana_supplier_created", supplierId: supplier.id },
    }).catch(() => {})

    return json({ supplier }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to create supplier", 500)
  }
}
