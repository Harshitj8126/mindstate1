import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse } from "@/lib/api-helpers"
import { getConsumerAuth } from "@/lib/asset-consumer-ai-auth"
import { listConsumerSessions, createConsumerSession } from "@/lib/asset-consumer-ai"
export const runtime = "nodejs"

// ─── GET /api/v1/asset/consumer/ai/sessions ─────────────────────────────────
// List the consumer's AI sessions (most recent first).
export async function GET(req: NextRequest) {
  const ctx = await getConsumerAuth(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const sp = req.nextUrl.searchParams
  const limit = Math.min(parseInt(sp.get("limit") || "10", 10) || 10, 50)
  try {
    const sessions = await listConsumerSessions(ctx.consumer.id, limit)
    return json({ sessions, total: sessions.length })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to list sessions", 500)
  }
}

const createSchema = z.object({
  language: z.string().min(2).max(10).optional(),
})

// ─── POST /api/v1/asset/consumer/ai/sessions ────────────────────────────────
// Create a new AI session.
export async function POST(req: NextRequest) {
  const ctx = await getConsumerAuth(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any
  try { body = await req.json() } catch { body = {} }
  const parsed = createSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  try {
    const session = await createConsumerSession(ctx.consumer.id, parsed.data.language || ctx.language)
    return json({ session }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to create session", 500)
  }
}
