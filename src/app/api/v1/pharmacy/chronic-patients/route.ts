import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { enrollChronicPatient, getChronicPatients } from "@/lib/pharmacy-erp/chronic-patient-service"
export const runtime = "nodejs"
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const patients = await getChronicPatients(ctx.tenant.id)
  return json({ patients })
}
const schema = z.object({ customerId: z.string(), condition: z.string(), prescriptionId: z.string().optional() })
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  const patient = await enrollChronicPatient(ctx.tenant.id, parsed.data)
  return json({ patient }, 201)
}
