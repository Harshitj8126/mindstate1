import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { parseFHIRPrescription, validateFHIRBundle } from "@/lib/pharmacy-erp/fhir-service"
export const runtime = "nodejs"

const schema = z.object({
  fhir: z.record(z.any()),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const validationError = validateFHIRBundle(parsed.data.fhir)
    if (validationError) return errorResponse(validationError, 422)
    const result = await parseFHIRPrescription(ctx.tenant.id, parsed.data.fhir)
    return json(result, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to parse FHIR prescription", 422)
  }
}
