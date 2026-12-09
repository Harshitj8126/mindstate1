import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { createProduct, getProducts } from "@/lib/msme-erp/product-service"
export const runtime = "nodejs"

const schema = z.object({
  categoryId: z.string(),
  name: z.string(),
  slug: z.string().optional(),
  description: z.string().optional(),
  shortDescription: z.string().optional(),
  brand: z.string().optional(),
  manufacturer: z.string().optional(),
  model: z.string().optional(),
  skuCode: z.string().optional(),
  barcode: z.string().optional(),
  mrp: z.number().optional(),
  salePrice: z.number(),
  costPrice: z.number().optional(),
  wholesalePrice: z.number().optional(),
  distributorPrice: z.number().optional(),
  hsnCode: z.string().optional(),
  gstRate: z.number().optional(),
  unitOfMeasure: z.string().optional(),
  packSize: z.string().optional(),
  reorderLevel: z.number().optional(),
  reorderQty: z.number().optional(),
  tags: z.array(z.string()).optional(),
  attributes: z.record(z.any()).optional(),
  isReturnable: z.boolean().optional(),
  returnWindowDays: z.number().int().optional(),
  warrantyMonths: z.number().int().optional(),
  isPerishable: z.boolean().optional(),
  shelfLifeDays: z.number().int().optional(),
  metaTitle: z.string().optional(),
  metaDescription: z.string().optional(),
  isSearchable: z.boolean().optional(),
  isActive: z.boolean().optional(),
  sortOrder: z.number().int().optional(),
})

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const url = new URL(req.url)
  const page = parseInt(url.searchParams.get("page") || "1")
  const pageSize = parseInt(url.searchParams.get("pageSize") || "24")
  const sortBy = url.searchParams.get("sortBy") as any || "newest"
  const filter = {
    categoryId: url.searchParams.get("categoryId") || undefined,
    search: url.searchParams.get("search") || undefined,
    brand: url.searchParams.get("brand") || undefined,
    tags: url.searchParams.get("tags") ? url.searchParams.get("tags")!.split(",") : undefined,
    isActive: url.searchParams.get("isActive") === "true" ? true : undefined,
    page, pageSize, sortBy,
  }
  const result = await getProducts(ctx.tenant.id, filter)
  return json(result)
}

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const product = await createProduct(ctx.tenant.id, parsed.data)
    return json({ product }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to create product", 422)
  }
}
