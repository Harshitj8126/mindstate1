// GET /api/v1/asset/promotion/templates
//
// Returns the 6 prebuilt campaign templates.
//
// Response: { templates: PromotionTemplate[] }
//
// Auth: business JWT via getAuthContext.

import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { PROMOTION_TEMPLATES } from "@/lib/asset-promotion-templates"

export const runtime = "nodejs"
export const maxDuration = 10

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  return json({ templates: PROMOTION_TEMPLATES })
}
