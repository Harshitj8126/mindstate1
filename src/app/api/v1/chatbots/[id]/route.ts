import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { z } from "zod"
import { getCachedResponse } from "@/lib/retrieval"

const updateSchema = z.object({
  name: z.string().min(2).max(40).optional(),
  avatarUrl: z.string().nullable().optional(),
  brandColor: z.string().optional(),
  tone: z.enum(["formal", "friendly", "casual"]).optional(),
  welcomeMsg: z.string().optional(),
  fallbackMsg: z.string().optional(),
  escalationMsg: z.string().optional(),
  language: z.enum(["auto", "en", "hi", "bn", "te", "mr", "ta", "gu", "ur", "kn", "or", "pa", "ml", "as", "bho"]).optional(),
  businessHoursStart: z.string().optional(),
  businessHoursEnd: z.string().optional(),
  isActive: z.boolean().optional(),
})

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  const chatbot = await db.chatbot.findFirst({ where: { id, tenantId: ctx.tenant.id } })
  if (!chatbot) return errorResponse("Chatbot not found", 404)
  return json({ chatbot })
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  const body = await req.json().catch(() => ({}))
  const parsed = updateSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  const existing = await db.chatbot.findFirst({ where: { id, tenantId: ctx.tenant.id } })
  if (!existing) return errorResponse("Chatbot not found", 404)

  const chatbot = await db.chatbot.update({ where: { id }, data: parsed.data })

  // Mark onboarding step 1 (named) complete if name changed
  if (parsed.data.name) {
    await db.onboardingProgress.upsert({
      where: { tenantId: ctx.tenant.id },
      create: { tenantId: ctx.tenant.id, step1Named: true },
      update: { step1Named: true },
    })
  }

  return json({ chatbot })
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  const existing = await db.chatbot.findFirst({ where: { id, tenantId: ctx.tenant.id } })
  if (!existing) return errorResponse("Chatbot not found", 404)

  // Don't allow deleting the last chatbot
  const count = await db.chatbot.count({ where: { tenantId: ctx.tenant.id } })
  if (count <= 1) return errorResponse("You must have at least one chatbot. Try editing it instead.", 400)

  await db.chatbot.delete({ where: { id } })
  return json({ success: true })
}
