import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getCategoryFacets } from "@/lib/msme-erp/catalog-search-service"
export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const url = new URL(req.url)
  const search = url.searchParams.get("search") || undefined
  try {
    const facets = await getCategoryFacets(ctx.tenant.id, search)
    return json({ facets })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch facets", 422)
  }
}
