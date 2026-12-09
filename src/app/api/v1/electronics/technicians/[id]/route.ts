import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getTechnician, updateTechnician, deactivateTechnician } from "@/lib/elec-erp/technician-service"
export const runtime = "nodejs"

const patchSchema = z.object({
  name: z.string().optional(),
  phone: z.string().optional(),
  email: z.string().email().optional().nullable(),
  specialities: z.array(z.string()).optional(),
  zones: z.array(z.string()).optional(),
  weeklyOffDays: z.array(z.string()).optional(),
  workingHoursStart: z.string().optional(),
  workingHoursEnd: z.string().optional(),
  isActive: z.boolean().optional(),
})

// ─── GET /api/v1/electronics/technicians/[id] ────────────────────────────────
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    const technician = await getTechnician(ctx.tenant.id, id)
    if (!technician) return errorResponse("Technician not found", 404)
    return json({ technician })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch technician", 422)
  }
}

// ─── PATCH /api/v1/electronics/technicians/[id] ──────────────────────────────
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = patchSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const technician = await updateTechnician(ctx.tenant.id, id, parsed.data)
    return json({ technician })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to update technician", 422)
  }
}

// ─── DELETE /api/v1/electronics/technicians/[id] ────────────────────────────
// deactivateTechnician
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    const result = await deactivateTechnician(ctx.tenant.id, id)
    return json({ result })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to deactivate technician", 422)
  }
}
