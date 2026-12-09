import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { bulkExportProducts } from "@/lib/msme-erp/product-service"
export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const url = new URL(req.url)
  const categoryId = url.searchParams.get("categoryId") || undefined
  try {
    const csv = await bulkExportProducts(ctx.tenant.id, categoryId ? { categoryId } : undefined)
    return new Response(csv, {
      headers: { "Content-Type": "text/csv", "Content-Disposition": "attachment; filename=products.csv" },
    })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to export", 422)
  }
}
