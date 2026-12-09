import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { recordRefill } from "@/lib/pharmacy-erp/chronic-patient-service"
export const runtime = "nodejs"
const schema = z.object({ prescriptionId: z.string().optional(), batchId: z.string().optional(), pharmacistRegNumber: z.string().optional() })
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try { const patient = await recordRefill(ctx.tenant.id, { chronicPatientId: id, ...parsed.data }); return json({ patient }) }
  catch (err: any) { return errorResponse(err?.message || "Failed to record refill", 500) }
}
