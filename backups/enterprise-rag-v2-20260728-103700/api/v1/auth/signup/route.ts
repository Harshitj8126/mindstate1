import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { hashPassword, signToken } from "@/lib/auth"
import { json, errorResponse, setAuthCookie, logEvent } from "@/lib/api-helpers"
import { z } from "zod"

const signupSchema = z.object({
  businessName: z.string().min(2, "Business name must be at least 2 characters"),
  businessType: z.string(),
  city: z.string().optional(),
  whatsappNumber: z.string().optional(),
  planTier: z.string().default("growth"),
  email: z.string().email("Invalid email"),
  password: z.string().min(6, "Password must be at least 6 characters"),
  name: z.string().optional(),
})

export async function POST(req: NextRequest) {
  try {
    const body = await req.json()
    const parsed = signupSchema.safeParse(body)
    if (!parsed.success) {
      return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
    }
    const { businessName, businessType, city, whatsappNumber, planTier, email, password, name } = parsed.data

    const existing = await db.user.findUnique({ where: { email } })
    if (existing) {
      return errorResponse("An account with this email already exists. Please log in.", 409)
    }

    const hashedPassword = hashPassword(password)

    const result = await db.$transaction(async (tx) => {
      const tenant = await tx.tenant.create({
        data: {
          name: businessName,
          businessType,
          city: city || null,
          whatsappNumber: whatsappNumber || null,
          planTier,
        },
      })

      const user = await tx.user.create({
        data: {
          email,
          name: name || businessName,
          hashedPassword,
          role: "owner",
          tenantId: tenant.id,
        },
      })

      const defaultChatbotName = `${businessName.split(" ")[0]} AI`
      const chatbot = await tx.chatbot.create({
        data: {
          tenantId: tenant.id,
          name: defaultChatbotName,
          welcomeMsg: `Namaste! Welcome to ${businessName}. How can I help you today?`,
          fallbackMsg: `I'm sorry, I don't have that information right now. Please call us for details.`,
          escalationMsg: `Let me connect you with our team. Please call us or message again — we'll respond shortly.`,
        },
      })

      const onboarding = await tx.onboardingProgress.create({
        data: { tenantId: tenant.id },
      })

      const subscription = await tx.subscription.create({
        data: {
          tenantId: tenant.id,
          plan: planTier,
          status: "trialing",
          currentPeriodEnd: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000),
        },
      })

      return { tenant, user, chatbot, onboarding, subscription }
    })

    const token = signToken({
      userId: result.user.id,
      tenantId: result.tenant.id,
      email: result.user.email,
      role: result.user.role,
    })

    await logEvent({
      tenantId: result.tenant.id,
      chatbotId: result.chatbot.id,
      eventType: "session_started",
      properties: { action: "signup", businessType },
    })

    const res = json({
      user: { id: result.user.id, email: result.user.email, name: result.user.name, role: result.user.role },
      tenantId: result.tenant.id,
    })
    return setAuthCookie(res, token)
  } catch (err: any) {
    console.error("[signup] error:", err)
    return errorResponse(err.message || "Signup failed", 500)
  }
}
