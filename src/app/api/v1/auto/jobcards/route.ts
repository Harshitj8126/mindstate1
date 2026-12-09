import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { z } from "zod"
import * as svc from "@/lib/auto-erp/auto-service"

// ─── GET /api/v1/auto/jobcards ───────────────────────────────────────────────
// List job cards with filters: status, priority, serviceType, vehicleId,
// assignedTech, bayNumber, paymentStatus, date range, search.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "auto_service") {
    return errorResponse("Auto service module is only available for auto service businesses", 403)
  }
  const sp = req.nextUrl.searchParams
  const result = await svc.listJobCards(ctx.tenant.id, {
    status: sp.get("status") || undefined,
    priority: sp.get("priority") || undefined,
    serviceType: sp.get("serviceType") || undefined,
    vehicleId: sp.get("vehicleId") || undefined,
    assignedTech: sp.get("assignedTech") || undefined,
    bayNumber: sp.get("bayNumber") || undefined,
    paymentStatus: sp.get("paymentStatus") || undefined,
    from: sp.get("from") || undefined,
    to: sp.get("to") || undefined,
    search: sp.get("search") || undefined,
    limit: sp.get("limit") ? Number(sp.get("limit")) : 100,
    skip: sp.get("skip") ? Number(sp.get("skip")) : 0,
  })

  const revenueAgg = await (await import("@/lib/db")).db.autoJobCard.aggregate({
    where: { tenantId: ctx.tenant.id, status: { in: ["completed", "delivered"] } },
    _sum: { totalAmount: true, laborCharge: true, partsTotal: true },
  })

  return json({
    ...result,
    revenue: {
      totalAmount: revenueAgg._sum.totalAmount || 0,
      labor: revenueAgg._sum.laborCharge || 0,
      parts: revenueAgg._sum.partsTotal || 0,
    },
  })
}

// ─── POST /api/v1/auto/jobcards ──────────────────────────────────────────────
const jobCardSchema = z.object({
  vehicleId: z.string().min(1, "Vehicle is required"),
  serviceType: z.enum(["periodic", "repair", "accident", "warranty", "custom"]).optional(),
  complaints: z.string().min(1, "Complaints are required"),
  diagnosis: z.string().optional(),
  workDone: z.array(z.any()).optional(),
  partsUsed: z.array(z.any()).optional(),
  laborCharge: z.number().min(0).optional(),
  partsTotal: z.number().min(0).optional(),
  totalAmount: z.number().min(0).optional(),
  priority: z.enum(["low", "normal", "high", "urgent"]).optional(),
  assignedTech: z.string().optional(),
  bayNumber: z.string().optional(),
  estimatedDelivery: z.string().optional().nullable(),
  notes: z.string().optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "auto_service") {
    return errorResponse("Auto service module is only available for auto service businesses", 403)
  }
  const body = await req.json().catch(() => ({}))
  const parsed = jobCardSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }
  try {
    const jobCard = await svc.createJobCard(ctx.tenant.id, parsed.data)
    await logEvent({
      tenantId: ctx.tenant.id,
      eventType: "auto_jobcard_created",
      properties: { jobCardId: jobCard.id, jobCardNumber: jobCard.jobCardNumber, vehicleId: parsed.data.vehicleId, status: jobCard.status },
    })
    return json({ jobCard }, 201)
  } catch (e: any) {
    return errorResponse(e.message, 400)
  }
}
