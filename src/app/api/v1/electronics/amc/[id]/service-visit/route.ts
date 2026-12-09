import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { recordServiceVisit } from "@/lib/elec-erp/amc-service"
export const runtime = "nodejs"

const schema = z.object({
  visitDate: z.coerce.date(),
  technicianId: z.string().optional(),
  notes: z.string().optional(),
})

// ─── POST /api/v1/electronics/amc/[id]/service-visit ────────────────────────
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const result = await recordServiceVisit(ctx.tenant.id, id, {
      visitDate: parsed.data.visitDate,
      technicianId: parsed.data.technicianId,
      notes: parsed.data.notes,
    })
    return json(result)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to record AMC service visit", 422)
  }
}
