// Active flash sales
import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getActiveFlashSales } from "@/lib/promo-service"
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const flashSales = await getActiveFlashSales(ctx.tenant.id)
  return json({ flashSales })
}
