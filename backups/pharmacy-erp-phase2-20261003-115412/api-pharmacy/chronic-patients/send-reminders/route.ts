import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { sendRefillReminders } from "@/lib/pharmacy-erp/chronic-patient-service"
export const runtime = "nodejs"
export const maxDuration = 30
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const result = await sendRefillReminders(ctx.tenant.id)
  return json(result)
}
