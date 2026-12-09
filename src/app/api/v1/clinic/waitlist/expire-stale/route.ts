import { NextRequest } from "next/server"
import { json, errorResponse } from "@/lib/api-helpers"
import { getClinicAuth } from "@/lib/clinic/api-helpers"
import { expireStaleWaitlist } from "@/lib/clinic/waitlist-service"
export const runtime = "nodejs"

// Called by cron daily at 2 AM.
export async function POST(req: NextRequest) {
  const { error, ctx } = await getClinicAuth(req); if (error) return error
  try {
    const count = await expireStaleWaitlist(ctx!.tenant.id)
    return json({ expired: count })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to expire waitlist", 422)
  }
}
