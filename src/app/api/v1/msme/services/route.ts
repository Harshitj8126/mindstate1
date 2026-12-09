import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { createService, getServices } from "@/lib/msme-erp/service-catalog-service"
export const runtime = "nodejs"

const schema = z.object({
  categoryId: z.string(),
  name: z.string(),
  slug: z.string().optional(),
  description: z.string().optional(),
  shortDescription: z.string().optional(),
  sacCode: z.string().optional(),
  gstRate: z.number().optional(),
  pricingModel: z.enum(["fixed", "hourly", "per_day", "per_session", "per_project", "retainer_monthly"]),
  defaultPrice: z.number(),
  defaultDurationMinutes: z.number().int().optional(),
  slaResponseTimeMins: z.number().int().optional(),
  slaResolutionTimeMins: z.number().int().optional(),
  isBookable: z.boolean().optional(),
  requiresPrePayment: z.boolean().optional(),
  tags: z.array(z.string()).optional(),
  attributes: z.record(z.any()).optional(),
  imageUrl: z.string().optional(),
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
  const filter = {
    categoryId: url.searchParams.get("categoryId") || undefined,
    pricingModel: url.searchParams.get("pricingModel") || undefined,
    isActive: url.searchParams.get("isActive") === "true" ? true : undefined,
    search: url.searchParams.get("search") || undefined,
    page, pageSize,
  }
  const result = await getServices(ctx.tenant.id, filter)
  return json(result)
}

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const service = await createService(ctx.tenant.id, parsed.data)
    return json({ service }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to create service", 422)
  }
}
