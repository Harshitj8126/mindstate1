import { NextRequest } from "next/server"
import { z } from "zod"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { saveFieldMapping } from "@/lib/integrations/connection-service"

export const runtime = "nodejs"
export const maxDuration = 15

// POST /api/v1/integrations/connections/:id/field-mappings — save field mappings
const schema = z.object({
  mappings: z.array(z.object({
    sourceField: z.string().min(1),
    canonicalField: z.string().min(1),
    transformRule: z.string().optional(),
  })).min(1, "At least one mapping is required"),
})

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.user.role !== "owner") return errorResponse("Only the owner can save field mappings", 403)

  const { id } = await params
  const body = await req.json().catch(() => ({}))
  const parsed = schema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  const result = await saveFieldMapping(ctx.tenant.id, id, ctx.user.id, parsed.data.mappings)
  if (!result.ok) return errorResponse("Connection not found", 404)

  return json({ success: true })
}
