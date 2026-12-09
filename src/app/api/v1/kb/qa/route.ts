import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { createQA, listQA } from "@/lib/kb-service"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 30

// GET /api/v1/kb/qa
//
// Lists Q&A pairs for the tenant. Supports the following query params:
//   - search: substring match against question + answer
//   - source: "manual" | "self_learning"
//   - isActive: "true" | "false"
//   - chatbotId: filter by chatbot
//   - page, pageSize: pagination (default 1, 20; max 100)
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const url = new URL(req.url)
  const search = url.searchParams.get("search") || undefined
  const sourceParam = url.searchParams.get("source")
  const source = sourceParam === "manual" || sourceParam === "self_learning" ? sourceParam : undefined
  const isActiveParam = url.searchParams.get("isActive")
  const isActive =
    isActiveParam === "true" ? true :
    isActiveParam === "false" ? false :
    undefined
  const chatbotId = url.searchParams.get("chatbotId") || undefined
  const page = parseInt(url.searchParams.get("page") || "1", 10)
  const pageSize = parseInt(url.searchParams.get("pageSize") || "20", 10)
  const result = await listQA(ctx.tenant.id, {
    search, source, isActive, chatbotId, page, pageSize,
  })
  return json(result)
}

// POST /api/v1/kb/qa
// Body: { question, answer, chatbotId?, isActive? }
//
// Creates a new Q&A pair. Generates an embedding of the question so the
// retrieval pipeline can search it by semantic similarity. Cache is NOT
// invalidated on create (existing cached responses are still valid).
const createSchema = z.object({
  question: z.string().min(1).max(2000),
  answer: z.string().min(1).max(8000),
  chatbotId: z.string().optional().nullable(),
  isActive: z.boolean().optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const body = await req.json().catch(() => ({}))
  const parsed = createSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }
  try {
    const qa = await createQA(ctx.tenant.id, {
      question: parsed.data.question,
      answer: parsed.data.answer,
      chatbotId: parsed.data.chatbotId,
      isActive: parsed.data.isActive,
      source: "manual",
    })
    return json({ qa }, 201)
  } catch (e: any) {
    return errorResponse(e?.message || "Failed to create Q&A pair", 400)
  }
}
