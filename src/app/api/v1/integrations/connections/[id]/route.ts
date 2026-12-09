import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getConnection, disconnectConnection } from "@/lib/integrations/connection-service"

export const runtime = "nodejs"
export const maxDuration = 30

// GET /api/v1/integrations/connections/:id — get one connection (never raw credentials)
// DELETE /api/v1/integrations/connections/:id — disconnect
// (test + sync + sync-jobs + field-mappings are in sub-routes)

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.user.role !== "owner") return errorResponse("Only the owner can view integrations", 403)

  const { id } = await params
  // Tenant scope enforced in the query — cross-tenant returns null → 404 (not 403).
  const detail = await getConnection(ctx.tenant.id, id)
  if (!detail) return errorResponse("Connection not found", 404)

  return json({ connection: detail })
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.user.role !== "owner") return errorResponse("Only the owner can disconnect integrations", 403)

  const { id } = await params
  const result = await disconnectConnection(ctx.tenant.id, id, ctx.user.id)
  if (!result.ok) return errorResponse(result.error || "Failed to disconnect", 400)

  return json({ success: true })
}
