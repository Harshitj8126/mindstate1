// Admin B2B orders dashboard
import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { db } from "@/lib/db"
export async function GET(req: NextRequest) {
  const ctx = await getAdminAuthContext(req); if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "marketplace_orders", "read")
  const sp = req.nextUrl.searchParams
  const where: any = {}
  if (sp.get("tenantId")) where.tenantId = sp.get("tenantId")
  if (sp.get("status")) where.status = sp.get("status")
  const [rows, total] = await Promise.all([
    db.b2BOrder.findMany({ where, orderBy: { placedAt: "desc" }, take: Number(sp.get("limit") || 50), skip: Number(sp.get("offset") || 0) }),
    db.b2BOrder.count({ where }),
  ])
  return adminJson({ rows, total })
}
