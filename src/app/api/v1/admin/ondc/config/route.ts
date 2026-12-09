// Admin ONDC config — get + upsert
import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { db } from "@/lib/db"
export async function GET(req: NextRequest) {
  const ctx = await getAdminAuthContext(req); if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "marketplace_orders", "read")
  const sp = req.nextUrl.searchParams
  const configs = await db.tenantOndcConfig.findMany({ where: sp.get("tenantId") ? { tenantId: sp.get("tenantId")! } : {}, include: { tenant: { select: { name: true } } } })
  return adminJson({ configs })
}
export async function POST(req: NextRequest) {
  const ctx = await getAdminAuthContext(req); if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "marketplace_orders", "write")
  const body = await req.json().catch(() => ({}))
  const config = await db.tenantOndcConfig.upsert({ where: { tenantId: body.tenantId }, update: { subscriberId: body.subscriberId, ondcRegistryUrl: body.ondcRegistryUrl, isActive: body.isActive }, create: { tenantId: body.tenantId, subscriberId: body.subscriberId, ondcRegistryUrl: body.ondcRegistryUrl || "https://ondc-mock-server.com", isActive: body.isActive || false } })
  return adminJson({ config })
}
