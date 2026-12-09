import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { fetchPatientHealthRecords } from "@/lib/pharmacy-erp/abdm-service"
export const runtime = "nodejs"

export async function GET(req: NextRequest, { params }: { params: Promise<{ abhaNumber: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { abhaNumber } = await params
  try {
    const result = await fetchPatientHealthRecords(abhaNumber)
    return json(result)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch records", 422)
  }
}
