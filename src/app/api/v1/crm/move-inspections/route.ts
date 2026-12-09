import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { logCrmAudit } from "@/lib/real-estate-audit-log"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/crm/move-inspections?leaseId=... — list
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "real_estate") return errorResponse("CRM is only available for Real Estate businesses", 403)

  const leaseId = req.nextUrl.searchParams.get("leaseId")
  const type = req.nextUrl.searchParams.get("type")
  const where: any = { tenantId: ctx.tenant.id }
  if (leaseId) where.leaseId = leaseId
  if (type) where.type = type

  const inspections = await db.crmMoveInspection.findMany({
    where,
    orderBy: { inspectionDate: "desc" },
  })
  return json({ inspections, count: inspections.length })
}

const inspectionSchema = z.object({
  leaseId: z.string().min(1),
  type: z.enum(["move_in", "move_out"]),
  inspectionDate: z.string(),
  rooms: z.array(z.any()).optional(),
  meterReadings: z.any().optional(),
  keyHandover: z.boolean().optional(),
  status: z.string().optional(),
  notes: z.string().optional(),
})

// POST /api/v1/crm/move-inspections — create
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "real_estate") return errorResponse("CRM is only available for Real Estate businesses", 403)

  const body = await req.json().catch(() => ({}))
  const parsed = inspectionSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  // Verify lease belongs to tenant
  const lease = await db.crmLease.findFirst({ where: { id: parsed.data.leaseId, tenantId: ctx.tenant.id } })
  if (!lease) return errorResponse("Lease not found", 404)

  const inspection = await db.crmMoveInspection.create({
    data: {
      tenantId: ctx.tenant.id,
      leaseId: parsed.data.leaseId,
      type: parsed.data.type,
      inspectionDate: new Date(parsed.data.inspectionDate),
      rooms: parsed.data.rooms ? JSON.stringify(parsed.data.rooms) : null,
      meterReadings: parsed.data.meterReadings ? JSON.stringify(parsed.data.meterReadings) : null,
      keyHandover: parsed.data.keyHandover ?? false,
      status: parsed.data.status || "scheduled",
      notes: parsed.data.notes,
    },
  })

  await logCrmAudit(ctx.tenant.id, "create", "CrmMoveInspection", inspection.id, undefined, inspection, ctx.user.id)
  return json({ inspection }, 201)
}
