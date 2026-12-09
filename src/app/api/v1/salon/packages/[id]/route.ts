import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/salon/packages/[id] — full package details
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "salon") return errorResponse("Salon module only", 403)
  const { id } = await params

  const pkg = await db.salonPackage.findFirst({
    where: { id, tenantId: ctx.tenant.id },
    include: { items: { include: { service: true }, orderBy: { sequence: "asc" } } },
  })
  if (!pkg) return errorResponse("Package not found", 404)
  return json({ package: pkg })
}

// DELETE /api/v1/salon/packages/[id] — soft delete
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "salon") return errorResponse("Salon module only", 403)
  const { id } = await params

  const existing = await db.salonPackage.findFirst({ where: { id, tenantId: ctx.tenant.id } })
  if (!existing) return errorResponse("Package not found", 404)
  await db.salonPackage.update({ where: { id }, data: { isActive: false } })
  return json({ success: true })
}
