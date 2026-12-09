import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { calculateCommission, computePayroll, getMonthlyPayrollReport, getEcrFile } from "@/lib/salon-payroll"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 30

const monthSchema = z.object({
  month: z.string().regex(/^\d{4}-\d{2}$/), // YYYY-MM
})

// GET /api/v1/salon/staff/performance?month=YYYY-MM — full payroll report
// POST /api/v1/salon/staff/performance?action=commission — single stylist commission
// POST /api/v1/salon/staff/performance?action=payslip — single stylist payslip
// GET /api/v1/salon/staff/performance?action=ecr&month=YYYY-MM — ECR CSV

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "salon") return errorResponse("Salon module only", 403)

  const action = req.nextUrl.searchParams.get("action") || "report"
  const month = req.nextUrl.searchParams.get("month") || new Date().toISOString().slice(0, 7)

  if (action === "report") {
    const result = await getMonthlyPayrollReport(ctx.tenant.id, month)
    if (!result.success) return errorResponse(result.error, 400)
    return json({ payroll: result.data, month })
  }
  if (action === "ecr") {
    const result = await getEcrFile(ctx.tenant.id, month)
    if (!result.success) return errorResponse(result.error, 400)
    return json({ ecr: result.data, month })
  }
  return errorResponse("Unknown action. Use ?action=report|ecr", 400)
}

const bodySchema = z.object({
  stylistId: z.string(),
  month: z.string().regex(/^\d{4}-\d{2}$/),
})

// POST /api/v1/salon/staff/performance?action=commission|payslip
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "salon") return errorResponse("Salon module only", 403)

  const action = req.nextUrl.searchParams.get("action") || "commission"
  const body = await req.json().catch(() => ({}))
  const parsed = bodySchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message, 422)

  if (action === "commission") {
    const result = await calculateCommission(ctx.tenant.id, parsed.data.stylistId, parsed.data.month)
    if (!result.success) return errorResponse(result.error, 400)
    return json({ commission: result.data })
  }
  if (action === "payslip") {
    const result = await computePayroll(ctx.tenant.id, parsed.data.stylistId, parsed.data.month)
    if (!result.success) return errorResponse(result.error, 400)
    return json({ payslip: result.data })
  }
  return errorResponse("Unknown action. Use ?action=commission|payslip", 400)
}
