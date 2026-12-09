import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { createCategory, getCategoryTree } from "@/lib/msme-erp/category-service"
export const runtime = "nodejs"

const schema = z.object({
  parentId: z.string().optional(),
  name: z.string(),
  slug: z.string().optional(),
  description: z.string().optional(),
  defaultHsnCode: z.string().optional(),
  defaultGstRate: z.number().optional(),
  defaultUnitOfMeasure: z.string().optional(),
  imageUrl: z.string().optional(),
  icon: z.string().optional(),
  sortOrder: z.number().int().optional(),
  metaTitle: z.string().optional(),
  metaDescription: z.string().optional(),
})

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const url = new URL(req.url)
  const includeInactive = url.searchParams.get("includeInactive") === "true"
  const tree = await getCategoryTree(ctx.tenant.id, includeInactive)
  return json({ tree })
}

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const category = await createCategory(ctx.tenant.id, parsed.data)
    return json({ category }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to create category", 422)
  }
}
