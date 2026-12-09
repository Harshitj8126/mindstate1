import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/salon/customers/[id] — fetch customer + their appointment history + lifetime stats
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "salon") return errorResponse("Salon module only", 403)
  const { id } = await params

  const customer = await db.salonCustomer.findFirst({
    where: { id, tenantId: ctx.tenant.id },
    include: {
      appointments: {
        orderBy: { scheduledAt: "desc" },
        take: 50,
        include: { service: { select: { name: true, category: true } }, stylist: { select: { name: true } } },
      },
    },
  })
  if (!customer) return errorResponse("Customer not found", 404)

  return json({ customer })
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "salon") return errorResponse("Salon module only", 403)
  const { id } = await params

  const existing = await db.salonCustomer.findFirst({ where: { id, tenantId: ctx.tenant.id } })
  if (!existing) return errorResponse("Customer not found", 404)

  await db.salonCustomer.delete({ where: { id } })
  return json({ success: true })
}
