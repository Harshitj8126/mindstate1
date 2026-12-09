// POST /api/v1/pharmacy/auto-po
import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { autoGeneratePO } from "@/lib/pharmacy-erp/supplier-service"
export const runtime = "nodejs"
export const maxDuration = 30
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  try { const result = await autoGeneratePO(ctx.tenant.id); return json(result, 201) }
  catch (err: any) { return errorResponse(err?.message || "Failed to auto-generate POs", 500) }
}
