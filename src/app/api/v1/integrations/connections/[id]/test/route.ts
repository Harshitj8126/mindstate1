import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { testConnection } from "@/lib/integrations/connection-service"

export const runtime = "nodejs"
export const maxDuration = 30

// POST /api/v1/integrations/connections/:id/test — run testConnection()
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.user.role !== "owner") return errorResponse("Only the owner can test integrations", 403)

  const { id } = await params
  const result = await testConnection(ctx.tenant.id, id, ctx.user.id)
  return json(result)
}
