import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { listSessions, createSession } from "@/lib/ai-copilot-service"
export const runtime = "nodejs"

// ─── GET /api/v1/ai-copilot/sessions ────────────────────────────────────────
// List the user's AI Copilot sessions (most recent first).
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const sp = req.nextUrl.searchParams
  const limit = Math.min(parseInt(sp.get("limit") || "10", 10) || 10, 50)
  try {
    const sessions = await listSessions(ctx.tenant.id, ctx.user.id, limit)
    return json({ sessions, total: sessions.length })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to list sessions", 500)
  }
}

const createSchema = z.object({
  title: z.string().max(100).optional(),
})

// ─── POST /api/v1/ai-copilot/sessions ────────────────────────────────────────
// Create a new AI Copilot session.
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any
  try { body = await req.json() } catch { body = {} }
  const parsed = createSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  try {
    const session = await createSession(ctx.tenant.id, ctx.user.id, parsed.data.title)
    return json({ session }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to create session", 500)
  }
}
