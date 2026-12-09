import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { saveTemplate, listTemplates, deleteTemplate } from "@/lib/broadcast-service-v2"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 15

// ─── GET /api/v1/broadcasts/templates?channel=... ──────────────────────────
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const channel = req.nextUrl.searchParams.get("channel") || undefined
  const templates = await listTemplates(ctx.tenant.id, { channel })
  return json({ templates, total: templates.length })
}

const postSchema = z.object({
  name: z.string().min(1).max(120),
  content: z.string().min(1).max(5000),
  channel: z.string().optional(),
  id: z.string().optional(),
})

// ─── POST /api/v1/broadcasts/templates ───────────────────────────────────────
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const body = await req.json().catch(() => ({}))
  const parsed = postSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  try {
    const result = await saveTemplate(ctx.tenant.id, {
      name: parsed.data.name,
      content: parsed.data.content,
      channel: parsed.data.channel,
      id: parsed.data.id,
    })
    return json({ template: result.template, created: result.created }, result.created ? 201 : 200)
  } catch (e: any) {
    return errorResponse(e?.message || "Failed to save template", 500)
  }
}

// ─── DELETE /api/v1/broadcasts/templates?id=... ─────────────────────────────
export async function DELETE(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const id = req.nextUrl.searchParams.get("id")
  if (!id) return errorResponse("id query param required", 422)
  try {
    const result = await deleteTemplate(ctx.tenant.id, id)
    return json(result)
  } catch (e: any) {
    return errorResponse(e?.message || "Failed to delete template", 500)
  }
}
