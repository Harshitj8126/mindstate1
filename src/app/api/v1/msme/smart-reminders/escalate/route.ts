import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { escalateReminders } from "@/lib/msme-erp/smart-reminder-service"
export const runtime = "nodejs"

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  try {
    const sentCount = await escalateReminders(ctx.tenant.id)
    return json({ sentCount })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to escalate reminders", 422)
  }
}
