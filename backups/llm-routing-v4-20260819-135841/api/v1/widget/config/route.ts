import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { json, errorResponse } from "@/lib/api-helpers"

// PUBLIC endpoint — no auth. Used by embedded website widgets.
export async function GET(req: NextRequest) {
  const chatbotId = req.nextUrl.searchParams.get("chatbot_id") || req.nextUrl.searchParams.get("chatbotId")
  if (!chatbotId) return errorResponse("chatbot_id required", 400)

  const chatbot = await db.chatbot.findUnique({
    where: { id: chatbotId },
    select: {
      id: true,
      name: true,
      avatarUrl: true,
      brandColor: true,
      welcomeMsg: true,
      fallbackMsg: true,
      escalationMsg: true,
      businessHoursStart: true,
      businessHoursEnd: true,
      isActive: true,
      tenantId: true,
      tenant: { select: { name: true, businessType: true } },
    },
  })
  if (!chatbot || !chatbot.isActive) return errorResponse("Chatbot not available", 404)

  return json({
    chatbot: {
      id: chatbot.id,
      name: chatbot.name,
      avatarUrl: chatbot.avatarUrl,
      brandColor: chatbot.brandColor,
      welcomeMsg: chatbot.welcomeMsg,
      fallbackMsg: chatbot.fallbackMsg,
      escalationMsg: chatbot.escalationMsg,
      businessHoursStart: chatbot.businessHoursStart,
      businessHoursEnd: chatbot.businessHoursEnd,
      businessName: chatbot.tenant.name,
    },
  })
}
