import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"
export const runtime = "nodejs"

const createSchema = z.object({
  partnerCode: z.string().min(1, "partnerCode is required"),
  partnerName: z.string().min(1, "partnerName is required"),
  partnerMerchantId: z.string().optional(),
  apiKey: z.string().optional(),
  apiSecret: z.string().optional(),
  apiBaseUrl: z.string().url().optional(),
  apiCheckPreapprovedPath: z.string().optional(),
  apiCreateLoanPath: z.string().optional(),
  apiStatusCheckPath: z.string().optional(),
  apiWebhookSecret: z.string().optional(),
  isActive: z.boolean().optional(),
  defaultCommissionPct: z.number().min(0).optional(),
})

// ─── POST /api/v1/electronics/emi-partners ──────────────────────────────────
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = createSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  const d = parsed.data
  try {
    const partner = await db.elecEmiPartner.create({
      data: {
        tenantId: ctx.tenant.id,
        partnerCode: d.partnerCode,
        partnerName: d.partnerName,
        partnerMerchantId: d.partnerMerchantId ?? null,
        apiKey: d.apiKey ?? null,
        apiSecret: d.apiSecret ?? null,
        apiBaseUrl: d.apiBaseUrl ?? null,
        apiCheckPreapprovedPath: d.apiCheckPreapprovedPath ?? null,
        apiCreateLoanPath: d.apiCreateLoanPath ?? null,
        apiStatusCheckPath: d.apiStatusCheckPath ?? null,
        apiWebhookSecret: d.apiWebhookSecret ?? null,
        isActive: d.isActive ?? true,
        defaultCommissionPct: d.defaultCommissionPct ?? 0.75,
      },
    })
    return json({ partner }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to create EMI partner", 422)
  }
}

// ─── GET /api/v1/electronics/emi-partners ────────────────────────────────────
// list (filter: partnerCode, isActive)
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const sp = req.nextUrl.searchParams
  const where: any = { tenantId: ctx.tenant.id }
  if (sp.get("partnerCode")) where.partnerCode = sp.get("partnerCode")
  const isActiveRaw = sp.get("isActive")
  if (isActiveRaw === "true") where.isActive = true
  else if (isActiveRaw === "false") where.isActive = false
  try {
    const partners = await db.elecEmiPartner.findMany({
      where,
      orderBy: { partnerName: "asc" },
      select: {
        id: true, tenantId: true, partnerCode: true, partnerName: true,
        partnerMerchantId: true, apiBaseUrl: true,
        apiCheckPreapprovedPath: true, apiCreateLoanPath: true, apiStatusCheckPath: true,
        isActive: true, defaultCommissionPct: true,
        rateCardJson: true, lastRateSyncAt: true, createdAt: true, updatedAt: true,
        // intentionally NOT returning apiKey / apiSecret / apiWebhookSecret in list view
      },
    })
    return json({ partners })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to list EMI partners", 422)
  }
}
