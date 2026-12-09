import { NextRequest } from "next/server"
import { errorResponse, json } from "@/lib/api-helpers"
import { requireDevAccess } from "@/lib/dev-access"
import { listQA, createQA } from "@/lib/kb-service"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 30

// GET /api/v1/dev/kb/qa — list Q&A pairs.
export async function GET(req: NextRequest) {
  const guard = await requireDevAccess(req, "kb:read")
  if (guard.error) return guard.error
  const ctx = guard.ctx!

  const sp = req.nextUrl.searchParams
  const isActiveParam = sp.get("isActive")
  const result = await listQA(ctx.tenant.id, {
    search: sp.get("search") || undefined,
    source: (sp.get("source") as any) || undefined,
    isActive: isActiveParam === "true" ? true : isActiveParam === "false" ? false : undefined,
    chatbotId: sp.get("chatbotId") || undefined,
    page: parseInt(sp.get("page") || "1", 10),
    pageSize: parseInt(sp.get("pageSize") || "20", 10),
  })
  return json(result)
}

// POST /api/v1/dev/kb/qa — create a Q&A pair.
const postSchema = z.object({
  question: z.string().min(1).max(2000),
  answer: z.string().min(1).max(8000),
  chatbotId: z.string().optional(),
  isActive: z.boolean().optional(),
})

export async function POST(req: NextRequest) {
  const guard = await requireDevAccess(req, "kb:write")
  if (guard.error) return guard.error
  const ctx = guard.ctx!

  const body = await req.json().catch(() => ({}))
  const parsed = postSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  try {
    const qa = await createQA(ctx.tenant.id, {
      question: parsed.data.question,
      answer: parsed.data.answer,
      chatbotId: parsed.data.chatbotId ?? null,
      source: "manual",
      isActive: parsed.data.isActive ?? true,
    })
    return json({ qa }, 201)
  } catch (e: any) {
    return errorResponse(e?.message || "Failed to create Q&A", 400)
  }
}
