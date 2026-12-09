import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getPorterConfig } from "@/lib/porter-service"

export const runtime = "nodejs"
export const maxDuration = 5

// GET /api/v1/delivery/config
// Returns Porter integration status (configured, devMode, apiBase, webhookSecretConfigured).
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const config = getPorterConfig()
  return json({ config })
}
