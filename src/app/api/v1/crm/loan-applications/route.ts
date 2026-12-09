import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/crm/loan-applications?status=applied
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "real_estate") return errorResponse("CRM is only available for Real Estate businesses", 403)

  const status = req.nextUrl.searchParams.get("status")
  const bookingId = req.nextUrl.searchParams.get("bookingId")
  const where: any = { tenantId: ctx.tenant.id }
  if (status) where.status = status
  if (bookingId) where.bookingId = bookingId

  const [apps, total] = await Promise.all([
    db.crmLoanApplication.findMany({
      where,
      include: {
        booking: { select: { bookingNumber: true, customerName: true, customerPhone: true } },
        lead: { select: { name: true, phone: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 100,
    }),
    db.crmLoanApplication.count({ where }),
  ])
  return json({ loanApplications: apps, total })
}

const loanSchema = z.object({
  bookingId: z.string().optional(),
  leadId: z.string().optional(),
  bank: z.enum(["HDFC", "SBI", "ICICI", "LICHFL", "Axis", "Kotak", "Other"]),
  loanAmount: z.number().min(1),
  sanctionAmount: z.number().optional(),
  sanctionDate: z.string().optional(),
  emiAmount: z.number().optional(),
  emiTenureMonths: z.number().optional(),
  interestRate: z.number().optional(),
  status: z.enum(["applied", "under_review", "sanctioned", "disbursing", "rejected", "closed"]).default("applied"),
  dlLink: z.string().optional(),
  disbursementSchedule: z.string().optional(),
  agentName: z.string().optional(),
  notes: z.string().optional(),
})

// POST /api/v1/crm/loan-applications
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "real_estate") return errorResponse("CRM is only available for Real Estate businesses", 403)

  const body = await req.json().catch(() => ({}))
  const parsed = loanSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  const app = await db.crmLoanApplication.create({
    data: {
      ...parsed.data,
      sanctionDate: parsed.data.sanctionDate ? new Date(parsed.data.sanctionDate) : null,
      tenantId: ctx.tenant.id,
    },
  })

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "session_started",
    properties: { action: "loan_application_created", loanAppId: app.id },
  })

  return json({ loanApplication: app }, 201)
}
