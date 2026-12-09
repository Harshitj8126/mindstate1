import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { createTechnician, getTechnicians } from "@/lib/elec-erp/technician-service"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/technicians ────────────────────────────────────
// list (filter: speciality, zone, isActive, page, pageSize)
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const sp = req.nextUrl.searchParams
  const page = parseInt(sp.get("page") || "1", 10) || 1
  const pageSize = parseInt(sp.get("pageSize") || "20", 10) || 20
  const isActiveRaw = sp.get("isActive")
  try {
    const result = await getTechnicians(ctx.tenant.id, {
      speciality: sp.get("speciality") || undefined,
      zone: sp.get("zone") || undefined,
      isActive: isActiveRaw === "true" ? true : isActiveRaw === "false" ? false : undefined,
      page,
      pageSize,
    })
    return json(result)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to list technicians", 422)
  }
}

// ─── POST /api/v1/electronics/technicians ────────────────────────────────────
const schema = z.object({
  name: z.string().min(1, "name is required"),
  phone: z.string().min(1, "phone is required"),
  email: z.string().email().optional().nullable(),
  specialities: z.array(z.string()).default([]),
  zones: z.array(z.string()).default([]),
  weeklyOffDays: z.array(z.string()).optional(),
  workingHoursStart: z.string().optional(),
  workingHoursEnd: z.string().optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const technician = await createTechnician(ctx.tenant.id, parsed.data)
    return json({ technician }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to create technician", 422)
  }
}
