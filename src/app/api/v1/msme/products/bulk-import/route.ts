import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { bulkImportProducts } from "@/lib/msme-erp/product-service"
export const runtime = "nodejs"

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const { csvData } = body || {}
  if (typeof csvData !== "string") return errorResponse("csvData is required (as a string)", 422)
  try {
    const result = await bulkImportProducts(ctx.tenant.id, csvData)
    return json(result)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to bulk import", 422)
  }
}
