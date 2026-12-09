import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { getPromoDetail } from "@/lib/admin/asset-promo-admin-service"

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "asset_promos", "read")
  const { id } = await params
  const promo = await getPromoDetail(id)
  if (!promo) return adminErrorResponse("Promo not found", 404)
  return adminJson({ promo })
}
