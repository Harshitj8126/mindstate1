import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { completeService } from "@/lib/elec-erp/service-request-service"
export const runtime = "nodejs"

const schema = z.object({
  diagnosisText: z.string().optional(),
  partsUsed: z.any().optional(),
  partsUsedJson: z.string().optional(),
  labourCharges: z.number().min(0).optional(),
  travelCharges: z.number().min(0).optional(),
  totalCost: z.number().min(0).optional(),
  photos: z.array(z.string()).optional(),
  photosJson: z.string().optional(),
  customerRating: z.number().min(1).max(5).optional(),
  customerFeedback: z.string().optional(),
})

// ─── POST /api/v1/electronics/service-assignments/[id]/complete ────────────
// technician marks completed (body: partsUsed, labour, photos, customerRating)
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  let body: any; try { body = await req.json() } catch { body = {} }
  const parsed = schema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const photosJson = parsed.data.photosJson ?? (parsed.data.photos ? JSON.stringify(parsed.data.photos) : undefined)
    const partsUsedJson =
      parsed.data.partsUsedJson ?? (parsed.data.partsUsed ? JSON.stringify(parsed.data.partsUsed) : undefined)
    const assignment = await completeService(ctx.tenant.id, id, {
      diagnosisText: parsed.data.diagnosisText,
      partsUsedJson,
      partsUsed: parsed.data.partsUsed,
      labourCharges: parsed.data.labourCharges,
      travelCharges: parsed.data.travelCharges,
      totalCost: parsed.data.totalCost,
      photosJson,
      customerRating: parsed.data.customerRating,
      customerFeedback: parsed.data.customerFeedback,
    })
    return json({ assignment })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to complete service", 422)
  }
}
