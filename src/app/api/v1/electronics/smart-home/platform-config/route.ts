import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getPlatformConfig } from "@/lib/elec-erp/smart-home-service"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/smart-home/platform-config ─────────────────────
// Query: platform
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const platform = req.nextUrl.searchParams.get("platform")
  if (!platform) return errorResponse("platform query parameter is required", 422)
  try {
    const config = getPlatformConfig(platform)
    return json({ config })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch platform config", 422)
  }
}
