import { NextRequest } from "next/server"
import { z } from "zod"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { emailServiceReport } from "@/lib/auto-erp/service-report-service"
export const runtime = "nodejs"
const schema = z.object({ email: z.string().email() })
export async function POST(req: NextRequest, { params }: { params: Promise<{ jobCardId: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "auto_service") return errorResponse("Auto service only", 403)
  const { jobCardId } = await params
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body); if (!parsed.success) return errorResponse("Invalid email", 422)
  try { const result = await emailServiceReport(ctx.tenant.id, jobCardId, parsed.data.email); return json(result) }
  catch (e: any) { return errorResponse(e?.message || "Failed", 500) }
}
