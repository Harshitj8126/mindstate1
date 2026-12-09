import { NextRequest } from "next/server"
import { json, errorResponse } from "@/lib/api-helpers"
import { getClinicAuth } from "@/lib/clinic/api-helpers"
import { checkIn } from "@/lib/clinic/booking-service"
export const runtime = "nodejs"

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { error } = await getClinicAuth(req); if (error) return error
  const { id } = await params
  try {
    const result = await checkIn(id)
    return json(result)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to check-in", 422)
  }
}
