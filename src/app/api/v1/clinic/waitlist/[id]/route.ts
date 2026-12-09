import { NextRequest } from "next/server"
import { json, errorResponse } from "@/lib/api-helpers"
import { getClinicAuth } from "@/lib/clinic/api-helpers"
import { cancelWaitlistEntry } from "@/lib/clinic/waitlist-service"
export const runtime = "nodejs"

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { error } = await getClinicAuth(req); if (error) return error
  const { id } = await params
  try {
    const result = await cancelWaitlistEntry(id)
    return json({ waitlist: result })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to cancel waitlist entry", 422)
  }
}
