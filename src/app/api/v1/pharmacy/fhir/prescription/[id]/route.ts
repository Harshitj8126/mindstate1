import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { convertPrescriptionToFHIR } from "@/lib/pharmacy-erp/fhir-service"
export const runtime = "nodejs"

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    const fhir = await convertPrescriptionToFHIR(id)
    return json(fhir)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to export FHIR prescription", 422)
  }
}
