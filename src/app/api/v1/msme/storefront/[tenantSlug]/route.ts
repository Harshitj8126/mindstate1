import { NextRequest } from "next/server"
import { json, errorResponse } from "@/lib/api-helpers"
import { getStorefront } from "@/lib/msme-erp/asset-storefront-service"
export const runtime = "nodejs"

// Public storefront — no auth check.
export async function GET(req: NextRequest, { params }: { params: Promise<{ tenantSlug: string }> }) {
  const { tenantSlug } = await params
  try {
    const storefront = await getStorefront(decodeURIComponent(tenantSlug))
    return json({ storefront })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch storefront", 404)
  }
}
