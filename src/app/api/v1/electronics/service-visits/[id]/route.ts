import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { updateVisit } from "@/lib/elec-erp/service-request-service"
export const runtime = "nodejs"

const patchSchema = z.object({
  arrivedAt: z.coerce.date().optional(),
  startedAt: z.coerce.date().optional(),
  completedAt: z.coerce.date().optional(),
  diagnosisText: z.string().optional(),
  partsUsedJson: z.string().optional(),
  labourCharges: z.number().min(0).optional(),
  travelCharges: z.number().min(0).optional(),
  totalCost: z.number().min(0).optional(),
  photosJson: z.string().optional(),
  customerSignatureUrl: z.string().optional(),
  customerRating: z.number().min(1).max(5).optional(),
  customerFeedback: z.string().optional(),
  status: z.string().optional(),
  notes: z.string().optional(),
})

// ─── PATCH /api/v1/electronics/service-visits/[id] ─────────────────────────
// updateVisit (arrivedAt, startedAt, completedAt, diagnosis, photos, signature)
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = patchSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const visit = await updateVisit(ctx.tenant.id, id, parsed.data)
    return json({ visit })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to update visit", 422)
  }
}
