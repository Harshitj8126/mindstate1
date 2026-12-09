import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"
export const runtime = "nodejs"

const patchSchema = z.object({
  partnerName: z.string().optional(),
  partnerMerchantId: z.string().optional().nullable(),
  apiKey: z.string().optional().nullable(),
  apiSecret: z.string().optional().nullable(),
  apiBaseUrl: z.string().optional().nullable(),
  apiCreatePolicyPath: z.string().optional().nullable(),
  apiStatusCheckPath: z.string().optional().nullable(),
  apiWebhookSecret: z.string().optional().nullable(),
  isActive: z.boolean().optional(),
  commissionPct: z.number().min(0).max(100).optional(),
  planCatalogJson: z.string().optional().nullable(),
})

// ─── PATCH /api/v1/electronics/ext-warranty-partners/[id] ──────────────────────
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = patchSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const existing = await db.elecExtWarrantyPartner.findFirst({
      where: { id, tenantId: ctx.tenant.id },
      select: { id: true },
    })
    if (!existing) return errorResponse("Warranty partner not found", 404)

    const data: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(parsed.data)) {
      if (v !== undefined) data[k] = v
    }

    const partner = await db.elecExtWarrantyPartner.update({
      where: { id: existing.id },
      data,
    })
    return json({ partner })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to update warranty partner", 422)
  }
}
