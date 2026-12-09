import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/crm/loan-applications/[id]
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "real_estate") return errorResponse("CRM is only available for Real Estate businesses", 403)
  const { id } = await params

  const app = await db.crmLoanApplication.findFirst({
    where: { id, tenantId: ctx.tenant.id },
    include: {
      booking: { select: { bookingNumber: true, customerName: true, customerPhone: true, agreementValue: true } },
      lead: { select: { name: true, phone: true, email: true } },
    },
  })
  if (!app) return errorResponse("Loan application not found", 404)
  return json({ loanApplication: app })
}

const updateSchema = z.object({
  sanctionAmount: z.number().optional(),
  sanctionDate: z.string().optional(),
  emiAmount: z.number().optional(),
  emiTenureMonths: z.number().optional(),
  interestRate: z.number().optional(),
  status: z.enum(["applied", "under_review", "sanctioned", "disbursing", "rejected", "closed"]).optional(),
  dlLink: z.string().optional(),
  disbursementSchedule: z.string().optional(),
  agentName: z.string().optional(),
  notes: z.string().optional(),
})

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "real_estate") return errorResponse("CRM is only available for Real Estate businesses", 403)
  const { id } = await params

  const existing = await db.crmLoanApplication.findFirst({ where: { id, tenantId: ctx.tenant.id } })
  if (!existing) return errorResponse("Loan application not found", 404)

  const body = await req.json().catch(() => ({}))
  const parsed = updateSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message, 422)

  const updateData: any = { ...parsed.data }
  if (parsed.data.sanctionDate) updateData.sanctionDate = new Date(parsed.data.sanctionDate)

  const app = await db.crmLoanApplication.update({ where: { id }, data: updateData })
  return json({ loanApplication: app })
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "real_estate") return errorResponse("CRM is only available for Real Estate businesses", 403)
  const { id } = await params

  const existing = await db.crmLoanApplication.findFirst({ where: { id, tenantId: ctx.tenant.id } })
  if (!existing) return errorResponse("Loan application not found", 404)

  await db.crmLoanApplication.delete({ where: { id } })
  return json({ success: true })
}
