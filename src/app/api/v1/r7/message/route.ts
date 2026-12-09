import { NextRequest, NextResponse } from "next/server"
import { getAuthContext } from "@/lib/api-helpers"

// POST /api/v1/r7/message
//
// Owner sends a message via the dashboard chat surface. Reuses the R7
// conversation manager (Phase 1A) with channel="dashboard".
//
// Phase 6 Do Not #2: "Do NOT make the dashboard chat surface the primary
// interface. WhatsApp is primary. The dashboard chat is a convenience for
// when the owner is at their computer."
// Phase 6 Do Not #5: "Do NOT use expensive LLMs for the dashboard chat surface.
// The dashboard chat uses Gemini Flash (same as the briefing)."

export const runtime = "nodejs"
export const maxDuration = 30

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx || !ctx.tenantId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  // Check that R7 is active for this tenant (Phase 6 Do Not #4)
  const { db } = await import("@/lib/db")
  const r7Active = await db.aiEmployeeRoleConfig.findFirst({
    where: { tenantId: ctx.tenantId, roleId: "R7", isActive: true },
    select: { id: true },
  }).catch(() => null)
  if (!r7Active) {
    return NextResponse.json(
      { error: "R7 Personal Assistant is not active. Subscribe to R7 (₹1,999/mo) to get your AI Chief of Staff." },
      { status: 403 },
    )
  }

  const body = await req.json().catch(() => ({}))
  const { message } = body
  if (!message || typeof message !== "string" || message.trim().length === 0) {
    return NextResponse.json({ error: "Message is required" }, { status: 400 })
  }

  try {
    const { handleOwnerMessage } = await import("@/lib/r7-assistant/conversation-manager")
    const conversationId = `r7-dashboard-${ctx.tenantId}`

    // Phase 6 deep validation: for the dashboard channel, the conversation
    // manager skips the WhatsApp send (channel !== "dashboard" check in
    // conversation-manager.ts). The response text is captured from the
    // most recent Message row persisted by the conversation manager.
    const result = await handleOwnerMessage({
      tenantId: ctx.tenantId,
      conversationId,
      ownerPhone: ctx.tenant?.whatsappNumber || "",
      message,
      channel: "dashboard",
      mediaType: "text",
    })

    // Fetch the most recent assistant message from this conversation
    let responseText = ""
    try {
      const recentMsg = await db.message.findFirst({
        where: { conversationId, role: "assistant" },
        orderBy: { createdAt: "desc" },
        select: { content: true },
      })
      if (recentMsg?.content && !recentMsg.content.startsWith("[R7 handled")) {
        responseText = recentMsg.content
      }
    } catch {}

    return NextResponse.json({
      ok: true,
      intent: result.intent,
      responseSent: result.responseSent,
      response: responseText || `I've processed your message. (Intent: ${result.intent})`,
      message: responseText || `I've processed your message. (Intent: ${result.intent})`,
    })
  } catch (err: any) {
    console.error("[r7/message] POST failed:", err?.message || err)
    return NextResponse.json(
      { error: String(err?.message || err).slice(0, 200) },
      { status: 500 },
    )
  }
}
