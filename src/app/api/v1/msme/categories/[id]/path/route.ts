import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getCategoryPath } from "@/lib/msme-erp/category-service"
export const runtime = "nodejs"

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    const path = await getCategoryPath(ctx.tenant.id, id)
    return json({ path })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch category path", 422)
  }
}
