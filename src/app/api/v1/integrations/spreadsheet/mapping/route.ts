import { NextRequest } from "next/server"
import { z } from "zod"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { saveFieldMapping, getConnection } from "@/lib/integrations/connection-service"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/integrations/spreadsheet/mapping?connectionId=X
// Returns the saved field mappings for a connection.
// POST /api/v1/integrations/spreadsheet/mapping
// Saves a column mapping for a connection.
// Body: { connectionId, mappings: [{ sourceField, canonicalField, transformRule? }] }

const saveSchema = z.object({
  connectionId: z.string().min(1),
  mappings: z.array(z.object({
    sourceField: z.string().min(1),
    canonicalField: z.string().min(1),
    transformRule: z.string().optional(),
  })).min(1),
})

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.user.role !== "owner") return errorResponse("Only the owner can view mappings", 403)

  const url = new URL(req.url)
  const connectionId = url.searchParams.get("connectionId")
  if (!connectionId) return errorResponse("connectionId query param is required", 422)

  const detail = await getConnection(ctx.tenant.id, connectionId)
  if (!detail) return errorResponse("Connection not found", 404)

  return json({ mappings: detail.fieldMappings })
}

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.user.role !== "owner") return errorResponse("Only the owner can save mappings", 403)

  const body = await req.json().catch(() => ({}))
  const parsed = saveSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  const result = await saveFieldMapping(ctx.tenant.id, parsed.data.connectionId, ctx.user.id, parsed.data.mappings)
  if (!result.ok) return errorResponse("Connection not found", 404)

  return json({ success: true })
}
