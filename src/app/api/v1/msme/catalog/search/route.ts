import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { searchCatalog } from "@/lib/msme-erp/catalog-search-service"
export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const url = new URL(req.url)
  const page = parseInt(url.searchParams.get("page") || "1")
  const pageSize = parseInt(url.searchParams.get("pageSize") || "24")
  const priceMin = url.searchParams.get("priceMin") ? parseFloat(url.searchParams.get("priceMin")!) : undefined
  const priceMax = url.searchParams.get("priceMax") ? parseFloat(url.searchParams.get("priceMax")!) : undefined
  const query = {
    search: url.searchParams.get("search") || undefined,
    categoryId: url.searchParams.get("categoryId") || undefined,
    categoryIds: url.searchParams.get("categoryIds") ? url.searchParams.get("categoryIds")!.split(",") : undefined,
    priceMin, priceMax,
    tags: url.searchParams.get("tags") ? url.searchParams.get("tags")!.split(",") : undefined,
    unitOfMeasure: url.searchParams.get("unitOfMeasure") || undefined,
    brand: url.searchParams.get("brand") || undefined,
    isActiveOnly: url.searchParams.get("isActiveOnly") !== "false",
    page, pageSize,
    sortBy: (url.searchParams.get("sortBy") as any) || "relevance",
  }
  try {
    const result = await searchCatalog(ctx.tenant.id, query)
    return json(result)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to search catalog", 422)
  }
}
