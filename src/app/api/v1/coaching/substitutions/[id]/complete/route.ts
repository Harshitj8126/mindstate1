import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { completeSubstitution } from "@/lib/coaching-erp/substitution-service"

// ─── POST /api/v1/coaching/substitutions/[id]/complete ────────────────────
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)
  const { id } = await params
  try {
    const result = await completeSubstitution(ctx.tenant.id, id)
    return json(result)
  } catch (e: any) {
    return errorResponse(e.message || "Failed to complete substitution", 422)
  }
}
