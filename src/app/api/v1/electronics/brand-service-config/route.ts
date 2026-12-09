import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { createBrandConfig, listBrandConfigs } from "@/lib/elec-erp/brand-service-api-service"
export const runtime = "nodejs"

const createSchema = z.object({
  brandCode: z.string().min(1, "brandCode is required"),
  brandName: z.string().min(1, "brandName is required"),
  apiBaseUrl: z.string().optional().nullable(),
  apiKey: z.string().optional().nullable(),
  apiSecret: z.string().optional().nullable(),
  dealerCode: z.string().optional().nullable(),
  isActive: z.boolean().optional(),
  supportsAutoTicket: z.boolean().optional(),
  supportsWarrantyCheck: z.boolean().optional(),
  supportsPartsOrder: z.boolean().optional(),
})

// ─── POST /api/v1/electronics/brand-service-config ─────────────────────────
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = createSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const config = await createBrandConfig(ctx.tenant.id, parsed.data)
    return json({ config }, 201)
  } catch (err: any) {
    if (err?.code === "P2002") {
      return errorResponse(`Brand config for ${parsed.data.brandCode} already exists for this tenant`, 409)
    }
    return errorResponse(err?.message || "Failed to create brand config", 422)
  }
}

// ─── GET /api/v1/electronics/brand-service-config ───────────────────────────
// list (filter: brandCode, isActive, page, pageSize)
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const sp = req.nextUrl.searchParams
  const page = parseInt(sp.get("page") || "1", 10) || 1
  const pageSize = parseInt(sp.get("pageSize") || "50", 10) || 50
  const isActiveStr = sp.get("isActive")
  let isActive: boolean | undefined
  if (isActiveStr === "true") isActive = true
  if (isActiveStr === "false") isActive = false
  try {
    const result = await listBrandConfigs(ctx.tenant.id, {
      brandCode: sp.get("brandCode") || undefined,
      isActive,
      page,
      pageSize,
    })
    return json(result)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to list brand configs", 422)
  }
}
