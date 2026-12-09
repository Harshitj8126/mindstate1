import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { calculateCommission, computePayroll, getMonthlyPayrollReport, getEcrFile } from "@/lib/salon-payroll"

export const runtime = "nodejs"
export const maxDuration = 30

// GET /api/v1/salon/staff/performance/[stylistId]?from=YYYY-MM-DD&to=YYYY-MM-DD
// POST /api/v1/salon/staff/performance?action=payroll&month=YYYY-MM&stylistId=...
// GET /api/v1/salon/staff/performance?month=YYYY-MM — full payroll report
// GET /api/v1/salon/staff/performance?action=ecr&month=YYYY-MM — ECR CSV

export async function GET(req: NextRequest, { params }: { params: Promise<{ stylistId: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "salon") return errorResponse("Salon module only", 403)
  const { stylistId } = await params

  const from = req.nextUrl.searchParams.get("from")
  const to = req.nextUrl.searchParams.get("to")
  const fromD = from ? new Date(from) : new Date(new Date().getFullYear(), new Date().getMonth(), 1)
  const toD = to ? new Date(to) : new Date()

  const { getStaffPerformance } = await import("@/lib/salon-payroll")
  const result = await getStaffPerformance(ctx.tenant.id, stylistId, fromD, toD)
  if (!result.success) return errorResponse(result.error, 400)
  return json({ performance: result.data })
}
