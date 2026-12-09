import { NextRequest } from "next/server"
import { adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { acceptInvite } from "@/lib/admin/team-service"

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}))
  try {
    const result = await acceptInvite(body.inviteToken, body.password, body.twoFactorSecret, body.twoFactorToken)
    return adminJson(result)
  } catch (e: any) {
    return adminErrorResponse(e.message, 400)
  }
}
