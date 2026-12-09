import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { updateBrandConfig } from "@/lib/elec-erp/brand-service-api-service"
export const runtime = "nodejs"

const patchSchema = z.object({
  brandName: z.string().optional(),
  apiBaseUrl: z.string().optional().nullable(),
  apiKey: z.string().optional().nullable(),
  apiSecret: z.string().optional().nullable(),
  dealerCode: z.string().optional().nullable(),
  apiCreateTicketPath: z.string().optional().nullable(),
  apiStatusCheckPath: z.string().optional().nullable(),
  apiWebhookSecret: z.string().optional().nullable(),
  supportsAutoTicket: z.boolean().optional(),
  supportsWarrantyCheck: z.boolean().optional(),
  supportsPartsOrder: z.boolean().optional(),
  isActive: z.boolean().optional(),
  lastSyncAt: z.coerce.date().optional().nullable(),
})

// ─── PATCH /api/v1/electronics/brand-service-config/[id] ────────────────────
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = patchSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const updated = await updateBrandConfig(ctx.tenant.id, id, parsed.data)
    return json({ config: updated })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to update brand config", 422)
  }
}
