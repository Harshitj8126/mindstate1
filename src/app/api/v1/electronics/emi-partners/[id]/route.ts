import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"
export const runtime = "nodejs"

const patchSchema = z.object({
  partnerName: z.string().optional(),
  partnerMerchantId: z.string().nullable().optional(),
  apiKey: z.string().nullable().optional(),
  apiSecret: z.string().nullable().optional(),
  apiBaseUrl: z.string().url().nullable().optional(),
  apiCheckPreapprovedPath: z.string().nullable().optional(),
  apiCreateLoanPath: z.string().nullable().optional(),
  apiStatusCheckPath: z.string().nullable().optional(),
  apiWebhookSecret: z.string().nullable().optional(),
  isActive: z.boolean().optional(),
  defaultCommissionPct: z.number().min(0).optional(),
})

// ─── PATCH /api/v1/electronics/emi-partners/[id] ──────────────────────────────
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = patchSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  const d = parsed.data

  // Verify tenant ownership.
  const existing = await db.elecEmiPartner.findFirst({
    where: { id, tenantId: ctx.tenant.id },
    select: { id: true },
  })
  if (!existing) return errorResponse("EMI partner not found", 404)

  try {
    const updated = await db.elecEmiPartner.update({
      where: { id },
      data: {
        ...(d.partnerName !== undefined ? { partnerName: d.partnerName } : {}),
        ...(d.partnerMerchantId !== undefined ? { partnerMerchantId: d.partnerMerchantId } : {}),
        ...(d.apiKey !== undefined ? { apiKey: d.apiKey } : {}),
        ...(d.apiSecret !== undefined ? { apiSecret: d.apiSecret } : {}),
        ...(d.apiBaseUrl !== undefined ? { apiBaseUrl: d.apiBaseUrl } : {}),
        ...(d.apiCheckPreapprovedPath !== undefined ? { apiCheckPreapprovedPath: d.apiCheckPreapprovedPath } : {}),
        ...(d.apiCreateLoanPath !== undefined ? { apiCreateLoanPath: d.apiCreateLoanPath } : {}),
        ...(d.apiStatusCheckPath !== undefined ? { apiStatusCheckPath: d.apiStatusCheckPath } : {}),
        ...(d.apiWebhookSecret !== undefined ? { apiWebhookSecret: d.apiWebhookSecret } : {}),
        ...(d.isActive !== undefined ? { isActive: d.isActive } : {}),
        ...(d.defaultCommissionPct !== undefined ? { defaultCommissionPct: d.defaultCommissionPct } : {}),
      },
    })
    return json({ partner: updated })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to update EMI partner", 422)
  }
}
