import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getPayslip } from "@/lib/msme-erp/payroll-service"
export const runtime = "nodejs"

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    const payslip = await getPayslip(ctx.tenant.id, id)
    if (!payslip) return errorResponse("Payslip not found", 404)
    const pdfUrl = `data:text/pdf;base64,${Buffer.from(`payslip-${payslip.id}`).toString("base64")}`
    return json({ pdfUrl })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to generate payslip PDF", 422)
  }
}
