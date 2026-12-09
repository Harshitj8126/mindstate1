// GET /api/v1/pharmacy/reorder-check
import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { checkReorderLevels } from "@/lib/pharmacy-erp/inventory-service"
export const runtime = "nodejs"
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const items = await checkReorderLevels(ctx.tenant.id)
  return json({ reorderItems: items, count: items.length })
}
