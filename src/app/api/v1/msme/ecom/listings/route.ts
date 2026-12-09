import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { publishListing, getListings } from "@/lib/msme-erp/ecom-listing-service"
export const runtime = "nodejs"

const publishSchema = z.object({
  productId: z.string().optional(),
  serviceId: z.string().optional(),
  assetCategoryId: z.string().optional(),
  isB2c: z.boolean().optional(),
  isB2b: z.boolean().optional(),
  minOrderQty: z.number().int().positive().optional(),
  maxOrderQty: z.number().int().positive().optional(),
  status: z.string().optional(),
})

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const url = new URL(req.url)
  const filter: any = {}
  const status = url.searchParams.get("status"); if (status) filter.status = status
  const isB2c = url.searchParams.get("isB2c"); if (isB2c !== null) filter.isB2c = isB2c === "true"
  const isB2b = url.searchParams.get("isB2b"); if (isB2b !== null) filter.isB2b = isB2b === "true"
  const page = url.searchParams.get("page"); if (page) filter.page = parseInt(page, 10)
  const pageSize = url.searchParams.get("pageSize"); if (pageSize) filter.pageSize = parseInt(pageSize, 10)
  try {
    const result = await getListings(ctx.tenant.id, filter)
    return json({ result })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to list listings", 422)
  }
}

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = publishSchema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const listing = await publishListing(ctx.tenant.id, parsed.data as any)
    return json({ listing }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to publish listing", 422)
  }
}
