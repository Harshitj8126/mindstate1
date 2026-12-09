import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { db } from "@/lib/db"
import {
  updateSupplier,
  deleteSupplier,
  type SupplierInput,
} from "@/lib/kirana-supplier"
import { z } from "zod"

// ─── GET /api/v1/kirana/suppliers/[id] ────────────────────────────────────────
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  const supplier = await db.supplier.findFirst({
    where: { id, tenantId: ctx.tenant.id },
    include: {
      _count: { select: { purchases: true, products: true } },
    },
  })
  if (!supplier) return errorResponse("Supplier not found", 404)

  return json({ supplier })
}

// ─── PUT /api/v1/kirana/suppliers/[id] ────────────────────────────────────────
const updateSchema = z.object({
  businessName: z.string().min(1).max(200).optional(),
  contactPersonName: z.string().max(120).nullable().optional(),
  contactNo: z.string().max(20).nullable().optional(),
  email: z.string().email().nullable().optional(),
  physicalAddress: z.string().max(500).nullable().optional(),
  city: z.string().max(100).nullable().optional(),
  state: z.string().max(100).nullable().optional(),
  gstNo: z.string().max(20).nullable().optional(),
  supplierType: z.string().max(40).optional(),
  creditPeriod: z.number().int().min(0).optional(),
  notes: z.string().max(1000).nullable().optional(),
  supplierCode: z.string().max(60).nullable().optional(),
  status: z.enum(["active", "inactive", "deleted"]).optional(),
})

export async function PUT(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  const existing = await db.supplier.findFirst({
    where: { id, tenantId: ctx.tenant.id },
    select: { id: true },
  })
  if (!existing) return errorResponse("Supplier not found", 404)

  const body = await req.json().catch(() => ({}))
  const parsed = updateSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  try {
    const supplier = await updateSupplier(ctx.tenant.id, id, parsed.data as Partial<SupplierInput>)
    return json({ supplier })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to update supplier", 500)
  }
}

// ─── DELETE /api/v1/kirana/suppliers/[id] ─────────────────────────────────────
// Soft-deletes the supplier (status = "deleted") so historical purchases remain
// intact. BLOCKED if the supplier has an outstandingBalance > 0 — caller must
// settle dues first.
export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  try {
    const result = await deleteSupplier(ctx.tenant.id, id)
    if (!result.deleted) {
      return errorResponse(result.reason || "Cannot delete supplier", 409)
    }

    await logEvent({
      tenantId: ctx.tenant.id,
      eventType: "session_started",
      properties: { action: "kirana_supplier_deleted", supplierId: id },
    }).catch(() => {})

    return json({ deleted: true })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to delete supplier", 500)
  }
}
