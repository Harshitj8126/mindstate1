import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { searchSuggestions } from "@/lib/msme-erp/catalog-search-service"
export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const url = new URL(req.url)
  const q = url.searchParams.get("q") || ""
  const limit = parseInt(url.searchParams.get("limit") || "10")
  try {
    const suggestions = await searchSuggestions(ctx.tenant.id, q, limit)
    return json({ suggestions })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch suggestions", 422)
  }
}
