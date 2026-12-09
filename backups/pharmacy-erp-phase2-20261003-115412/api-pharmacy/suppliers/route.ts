// GET /api/v1/pharmacy/suppliers — list suppliers
// POST /api/v1/pharmacy/suppliers — create supplier
import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { createSupplier, getSuppliers } from "@/lib/pharmacy-erp/supplier-service"
export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const suppliers = await getSuppliers(ctx.tenant.id)
  return json({ suppliers })
}

const supplierSchema = z.object({
  name: z.string().min(1), contactPerson: z.string().optional(), phone: z.string().optional(),
  email: z.string().email().optional(), address: z.string().optional(), city: z.string().optional(),
  state: z.string().optional(), gstin: z.string().optional(), drugLicenseNumber: z.string().optional(),
  paymentTerms: z.string().optional(),
})
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any
  try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = supplierSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const supplier = await createSupplier(ctx.tenant.id, parsed.data)
    return json({ supplier }, 201)
  } catch (err: any) { return errorResponse(err?.message || "Failed to create supplier", 500) }
}
