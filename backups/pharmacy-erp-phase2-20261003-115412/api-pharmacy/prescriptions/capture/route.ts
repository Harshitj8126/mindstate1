// POST /api/v1/pharmacy/prescriptions/capture
import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { capturePrescription } from "@/lib/pharmacy-erp/prescription-service"
export const runtime = "nodejs"
export const maxDuration = 60
const captureSchema = z.object({
  image: z.string().min(100), patientName: z.string().min(1),
  patientPhone: z.string().optional(), patientAge: z.number().int().optional(),
  patientGender: z.string().optional(), customerName: z.string().optional(),
  doctorName: z.string().optional(), doctorRegNumber: z.string().optional(), diagnosis: z.string().optional(),
})
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any
  try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = captureSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const result = await capturePrescription(ctx.tenant.id, parsed.data)
    return json(result, 201)
  } catch (err: any) { return errorResponse(err?.message || "Failed to capture prescription", 500) }
}
