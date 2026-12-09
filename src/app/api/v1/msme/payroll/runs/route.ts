import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getPayrollRuns, runPayroll } from "@/lib/msme-erp/payroll-service"
export const runtime = "nodejs"

const employeeSchema = z.object({
  contactId: z.string(),
  employeeName: z.string(),
  employeePan: z.string().optional(),
  employeeBankAccountId: z.string().optional(),
  basic: z.number(),
  hra: z.number(),
  conveyance: z.number(),
  specialAllowance: z.number(),
  otherAllowances: z.record(z.number()).optional(),
  pfApplicable: z.boolean(),
  esiApplicable: z.boolean(),
  profTaxState: z.string(),
  tdsApplicable: z.boolean(),
  otherDeductions: z.record(z.number()).optional(),
})

const schema = z.object({
  month: z.number().int().min(1).max(12),
  fy: z.string(),
  branchId: z.string().optional(),
  employees: z.array(employeeSchema).min(1),
  notes: z.string().optional(),
})

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const url = new URL(req.url)
  const filter: any = {}
  const month = url.searchParams.get("month")
  if (month) filter.month = parseInt(month)
  const fy = url.searchParams.get("fy")
  if (fy) filter.fy = fy
  const status = url.searchParams.get("status")
  if (status) filter.status = status
  const branchId = url.searchParams.get("branchId")
  if (branchId) filter.branchId = branchId
  try {
    const runs = await getPayrollRuns(ctx.tenant.id, filter)
    return json({ runs })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to list payroll runs", 422)
  }
}

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const run = await runPayroll(ctx.tenant.id, parsed.data as any)
    return json({ run }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to run payroll", 422)
  }
}
