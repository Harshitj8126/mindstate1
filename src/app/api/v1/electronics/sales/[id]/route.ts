import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { z } from "zod"

const updateSchema = z.object({
  customerName: z.string().optional(),
  customerPhone: z.string().optional(),
  customerEmail: z.string().email().nullable().optional().or(z.literal("")),
  invoiceNumber: z.string().optional(),
  salePrice: z.number().min(0).optional(),
  serialNumber: z.string().nullable().optional(),
  status: z.enum(["sold", "returned", "exchanged"]).optional(),
  notes: z.string().nullable().optional(),
})

// ─── GET /api/v1/electronics/sales/[id] ──────────────────────────────────────
// Sale detail with product info
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  if (ctx.tenant.businessType !== "electronics") {
    return errorResponse("Electronics module is only available for electronics businesses", 403)
  }

  const sale = await db.elecSale.findFirst({
    where: { id, tenantId: ctx.tenant.id },
    include: {
      product: {
        select: {
          id: true, name: true, brand: true, model: true,
          category: true, price: true, warrantyMonths: true,
        },
      },
      serviceRequests: {
        orderBy: { createdAt: "desc" },
        take: 10,
        select: {
          id: true, status: true, priority: true, serviceType: true,
          issueDescription: true, warrantyClaim: true, createdAt: true,
        },
      },
    },
  })
  if (!sale) return errorResponse("Sale not found", 404)

  return json({ sale })
}

// ─── PATCH /api/v1/electronics/sales/[id] ───────────────────────────────────
// Update sale status (and other editable fields)
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  if (ctx.tenant.businessType !== "electronics") {
    return errorResponse("Electronics module is only available for electronics businesses", 403)
  }

  const body = await req.json().catch(() => ({}))
  const parsed = updateSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  const existing = await db.elecSale.findFirst({
    where: { id, tenantId: ctx.tenant.id },
    include: { product: { select: { id: true, stockQuantity: true } } },
  })
  if (!existing) return errorResponse("Sale not found", 404)

  // If status transitions to "returned", restock the product
  // (only do this once — when status moves away from "returned" → other)
  const wasReturned = existing.status === "returned"
  const willBeReturned = parsed.data.status === "returned"
  if (!wasReturned && willBeReturned) {
    // Sale becomes a return — restock the product
    await db.elecProduct.update({
      where: { id: existing.productId },
      data: { stockQuantity: { increment: 1 } },
    })
  } else if (wasReturned && !willBeReturned && parsed.data.status) {
    // Sale moves out of returned back to sold/exchanged — decrement again
    if (existing.product && existing.product.stockQuantity > 0) {
      await db.elecProduct.update({
        where: { id: existing.productId },
        data: { stockQuantity: { decrement: 1 } },
      })
    }
  }

  const { customerEmail, ...rest } = parsed.data
  const updateData: any = { ...rest }
  if (customerEmail !== undefined) updateData.customerEmail = customerEmail || null

  const sale = await db.elecSale.update({ where: { id }, data: updateData })

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "elec_sale_updated",
    properties: { saleId: sale.id, status: sale.status, invoiceNumber: sale.invoiceNumber },
  })

  return json({ sale })
}

// ─── DELETE /api/v1/electronics/sales/[id] ──────────────────────────────────
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  if (ctx.tenant.businessType !== "electronics") {
    return errorResponse("Electronics module is only available for electronics businesses", 403)
  }

  const existing = await db.elecSale.findFirst({ where: { id, tenantId: ctx.tenant.id } })
  if (!existing) return errorResponse("Sale not found", 404)

  await db.elecSale.delete({ where: { id } })

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "elec_sale_deleted",
    properties: { saleId: id, invoiceNumber: existing.invoiceNumber },
  })

  return json({ success: true })
}
