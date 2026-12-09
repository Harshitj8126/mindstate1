import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import {
  saveRecipientList,
  listRecipientLists,
  deleteRecipientList,
} from "@/lib/broadcast-service-v2"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 15

// ─── GET /api/v1/broadcasts/recipient-lists ──────────────────────────────────
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const lists = await listRecipientLists(ctx.tenant.id)
  return json({ recipientLists: lists, total: lists.length })
}

const postSchema = z.object({
  name: z.string().min(1).max(120),
  description: z.string().optional(),
  recipientIds: z.array(z.string()).min(1).max(10000),
  id: z.string().optional(),
})

// ─── POST /api/v1/broadcasts/recipient-lists ─────────────────────────────────
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const body = await req.json().catch(() => ({}))
  const parsed = postSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  try {
    const result = await saveRecipientList(ctx.tenant.id, {
      name: parsed.data.name,
      description: parsed.data.description,
      recipientIds: parsed.data.recipientIds,
      id: parsed.data.id,
    })
    return json({ recipientList: result.list, created: result.created }, result.created ? 201 : 200)
  } catch (e: any) {
    return errorResponse(e?.message || "Failed to save recipient list", 500)
  }
}

// ─── DELETE /api/v1/broadcasts/recipient-lists?id=... ────────────────────────
export async function DELETE(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const id = req.nextUrl.searchParams.get("id")
  if (!id) return errorResponse("id query param required", 422)
  try {
    const result = await deleteRecipientList(ctx.tenant.id, id)
    return json(result)
  } catch (e: any) {
    return errorResponse(e?.message || "Failed to delete recipient list", 500)
  }
}
