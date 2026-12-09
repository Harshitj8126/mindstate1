import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getQA, updateQA, deleteQA } from "@/lib/kb-service"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 30

// GET /api/v1/kb/qa/[id]
//
// Fetch a single Q&A pair by ID.
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  const qa = await getQA(ctx.tenant.id, id)
  if (!qa) return errorResponse("Q&A pair not found", 404)
  return json({ qa })
}

// PATCH /api/v1/kb/qa/[id]
// Body: { question?, answer?, chatbotId?, isActive? }
//
// Updates a Q&A pair. If the question text CHANGES, regenerates the embedding.
// ALWAYS invalidates the tenant's query cache so the edited answer takes
// effect on the very next customer question (requirement 3).
const updateSchema = z.object({
  question: z.string().min(1).max(2000).optional(),
  answer: z.string().min(1).max(8000).optional(),
  chatbotId: z.string().optional().nullable(),
  isActive: z.boolean().optional(),
})

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  const body = await req.json().catch(() => ({}))
  const parsed = updateSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }
  try {
    const qa = await updateQA(ctx.tenant.id, id, parsed.data)
    if (!qa) return errorResponse("Q&A pair not found", 404)
    return json({ qa })
  } catch (e: any) {
    return errorResponse(e?.message || "Failed to update Q&A pair", 400)
  }
}

// DELETE /api/v1/kb/qa/[id]
//
// Deletes a Q&A pair. Invalidates the tenant's query cache (a previously
// cached response might have referenced this Q&A pair).
export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  const ok = await deleteQA(ctx.tenant.id, id)
  if (!ok) return errorResponse("Q&A pair not found", 404)
  return json({ ok: true })
}
