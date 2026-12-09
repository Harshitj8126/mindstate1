import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"
export const runtime = "nodejs"

const createSchema = z.object({
  partnerCode: z.string().min(1, "partnerCode is required"),
  partnerName: z.string().min(1, "partnerName is required"),
  partnerMerchantId: z.string().optional().nullable(),
  apiKey: z.string().optional().nullable(),
  apiSecret: z.string().optional().nullable(),
  apiBaseUrl: z.string().optional().nullable(),
  apiCreatePolicyPath: z.string().optional().nullable(),
  apiStatusCheckPath: z.string().optional().nullable(),
  apiWebhookSecret: z.string().optional().nullable(),
  isActive: z.boolean().optional(),
  commissionPct: z.number().min(0).max(100).optional(),
})

// ─── POST /api/v1/electronics/ext-warranty-partners ────────────────────────────
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = createSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const existing = await db.elecExtWarrantyPartner.findUnique({
      where: { tenantId_partnerCode: { tenantId: ctx.tenant.id, partnerCode: parsed.data.partnerCode } },
    })
    if (existing) return errorResponse(`Partner ${parsed.data.partnerCode} already exists`, 409)
    const partner = await db.elecExtWarrantyPartner.create({
      data: {
        tenantId: ctx.tenant.id,
        partnerCode: parsed.data.partnerCode,
        partnerName: parsed.data.partnerName,
        partnerMerchantId: parsed.data.partnerMerchantId ?? null,
        apiKey: parsed.data.apiKey ?? null,
        apiSecret: parsed.data.apiSecret ?? null,
        apiBaseUrl: parsed.data.apiBaseUrl ?? null,
        apiCreatePolicyPath: parsed.data.apiCreatePolicyPath ?? null,
        apiStatusCheckPath: parsed.data.apiStatusCheckPath ?? null,
        apiWebhookSecret: parsed.data.apiWebhookSecret ?? null,
        isActive: parsed.data.isActive ?? true,
        commissionPct: parsed.data.commissionPct ?? 10,
      },
    })
    return json({ partner }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to create warranty partner", 422)
  }
}

// ─── GET /api/v1/electronics/ext-warranty-partners ─────────────────────────────
// list (filter: partnerCode, isActive)
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const sp = req.nextUrl.searchParams
  try {
    const where: { tenantId: string; partnerCode?: string; isActive?: boolean } = {
      tenantId: ctx.tenant.id,
    }
    if (sp.get("partnerCode")) where.partnerCode = sp.get("partnerCode") as string
    const isActiveParam = sp.get("isActive")
    if (isActiveParam === "true") where.isActive = true
    else if (isActiveParam === "false") where.isActive = false

    const partners = await db.elecExtWarrantyPartner.findMany({
      where,
      orderBy: { createdAt: "desc" },
    })
    return json({ partners })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to list warranty partners", 422)
  }
}
