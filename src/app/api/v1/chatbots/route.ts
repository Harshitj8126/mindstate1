import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse, getPlanConfig, logEvent } from "@/lib/api-helpers"
import { z } from "zod"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const chatbots = await db.chatbot.findMany({
    where: { tenantId: ctx.tenant.id },
    orderBy: { createdAt: "asc" },
    include: { _count: { select: { documents: true, conversations: true } } },
  })
  return json({ chatbots })
}

const createSchema = z.object({
  name: z.string().min(2).max(40),
  welcomeMsg: z.string().optional(),
  fallbackMsg: z.string().optional(),
  escalationMsg: z.string().optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const plan = getPlanConfig(ctx.tenant.planTier)
  const count = await db.chatbot.count({ where: { tenantId: ctx.tenant.id } })
  if (plan.maxChatbots > 0 && count >= plan.maxChatbots) {
    return errorResponse(`Your ${plan.name} plan allows up to ${plan.maxChatbots} chatbot(s). Upgrade to create more.`, 403)
  }

  const body = await req.json().catch(() => ({}))
  const parsed = createSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  const chatbot = await db.chatbot.create({
    data: {
      tenantId: ctx.tenant.id,
      name: parsed.data.name,
      welcomeMsg: parsed.data.welcomeMsg || `Namaste! Welcome to ${ctx.tenant.name}. How can I help you today?`,
      fallbackMsg: parsed.data.fallbackMsg || "I'm sorry, I don't have that information right now. Please call us for details.",
      escalationMsg: parsed.data.escalationMsg || "Let me connect you with our team. Please call us or message again.",
    },
  })

  await logEvent({ tenantId: ctx.tenant.id, chatbotId: chatbot.id, eventType: "session_started", properties: { action: "chatbot_created" } })
  return json({ chatbot }, 201)
}
