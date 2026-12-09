import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { logCrmAudit } from "@/lib/real-estate-audit-log"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 15

const markPaidSchema = z.object({
  paidDate: z.string().optional(),
  receiptUrl: z.string().optional(),
})

// POST /api/v1/crm/leases/[id]/rent-schedule/[itemId]/mark-paid — mark rent paid
// Sets status = "paid", paidDate (default now), receiptUrl optional
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; itemId: string }> },
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "real_estate") return errorResponse("CRM is only available for Real Estate businesses", 403)
  const { id, itemId } = await params

  // Verify lease belongs to tenant
  const lease = await db.crmLease.findFirst({ where: { id, tenantId: ctx.tenant.id } })
  if (!lease) return errorResponse("Lease not found", 404)

  const existing = await db.crmRentSchedule.findUnique({ where: { id: itemId } })
  if (!existing || existing.leaseId !== id) {
    return errorResponse("Rent schedule item not found", 404)
  }
  if (existing.status === "paid") return errorResponse("Rent already marked paid", 400)

  const body = await req.json().catch(() => ({}))
  const parsed = markPaidSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  const updated = await db.crmRentSchedule.update({
    where: { id: itemId },
    data: {
      status: "paid",
      paidDate: parsed.data.paidDate ? new Date(parsed.data.paidDate) : new Date(),
      receiptUrl: parsed.data.receiptUrl,
    },
  })

  await logCrmAudit(ctx.tenant.id, "status_change", "CrmRentSchedule", itemId, existing, updated, ctx.user.id)
  return json({ rentScheduleItem: updated })
}
