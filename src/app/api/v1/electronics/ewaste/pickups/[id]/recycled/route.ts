import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { markRecycled } from "@/lib/elec-erp/ewaste-service"
export const runtime = "nodejs"

const schema = z.object({
  totalWeightKg: z.number().min(0, "totalWeightKg must be ≥ 0"),
  totalEprCreditKg: z.number().min(0, "totalEprCreditKg must be ≥ 0"),
  eprCertificateUrl: z.string().min(1, "eprCertificateUrl is required"),
  notes: z.string().optional().nullable(),
})

// ─── POST /api/v1/electronics/ewaste/pickups/[id]/recycled ─────────────────────
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const result = await markRecycled(ctx.tenant.id, id, {
      totalWeightKg: parsed.data.totalWeightKg,
      totalEprCreditKg: parsed.data.totalEprCreditKg,
      eprCertificateUrl: parsed.data.eprCertificateUrl,
      notes: parsed.data.notes ?? null,
    })
    return json(result)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to mark pickup as recycled", 422)
  }
}
