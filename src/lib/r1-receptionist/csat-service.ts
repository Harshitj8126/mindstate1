// src/lib/r1-receptionist/csat-service.ts
//
// R1 Receptionist — Phase 6: CSAT Survey Service.
//
// Schedules a CSAT survey 1 hour after a conversation is resolved (booking
// confirmed, order placed, escalation resolved). The survey is sent via
// WhatsApp: "How was your experience? Reply 1-5." The customer's response
// is stored in CsatSurvey. Phase 5's metrics service reads from this table.

import { db } from "@/lib/db"
import { sendMessage } from "@/lib/whatsapp-service"

export async function scheduleCsatSurvey(params: {
  tenantId: string
  conversationId: string
  customerPhone: string
  surveyType: "post_resolution" | "post_booking" | "post_order" | "post_escalation"
}): Promise<void> {
  const sendAt = new Date(Date.now() + 60 * 60 * 1000) // 1 hour from now
  await db.scheduledJob.create({
    data: {
      tenantId: params.tenantId,
      jobType: "r1_csat_survey",
      scheduledAt: sendAt,
      status: "pending",
      payload: JSON.stringify({
        conversationId: params.conversationId,
        customerPhone: params.customerPhone,
        surveyType: params.surveyType,
      }),
    },
  })
  await db.csatSurvey.create({
    data: {
      tenantId: params.tenantId,
      conversationId: params.conversationId,
      customerPhone: params.customerPhone,
      rating: 0, // 0 = not yet responded
      surveyType: params.surveyType,
      sentAt: new Date(),
    },
  })
}

export async function sendDueCsatSurveys(): Promise<{ sent: number; failed: number }> {
  const now = new Date()
  const dueJobs = await db.scheduledJob.findMany({
    where: { jobType: "r1_csat_survey", status: "pending", scheduledAt: { lte: now } },
    take: 50,
  })
  let sent = 0
  let failed = 0
  for (const job of dueJobs) {
    if (!job.payload) { await db.scheduledJob.update({ where: { id: job.id }, data: { status: "failed", completedAt: now } }); failed++; continue }
    const payload = JSON.parse(job.payload)
    try {
      await sendMessage(payload.customerPhone, `How was your experience with our service today? Reply with a number:

1 — Poor
2 — Fair
3 — Good
4 — Very Good
5 — Excellent

Your feedback helps us improve!`)
      await db.scheduledJob.update({ where: { id: job.id }, data: { status: "completed", completedAt: now } })
      sent++
    } catch (e: any) {
      console.error("CSAT send failed:", e)
      await db.scheduledJob.update({ where: { id: job.id }, data: { status: "failed", errorMessage: String(e?.message || e).slice(0, 500), completedAt: now } })
      failed++
    }
  }
  return { sent, failed }
}

export async function handleCsatResponse(params: {
  tenantId: string
  conversationId: string
  customerPhone: string
  rating: number
  feedbackText?: string
}): Promise<{ handled: boolean }> {
  if (params.rating < 1 || params.rating > 5) return { handled: false }
  const survey = await db.csatSurvey.findFirst({
    where: { tenantId: params.tenantId, conversationId: params.conversationId, rating: 0 },
    orderBy: { sentAt: "desc" },
  })
  if (!survey) return { handled: false }
  await db.csatSurvey.update({
    where: { id: survey.id },
    data: { rating: params.rating, feedbackText: params.feedbackText, respondedAt: new Date() },
  })
  const thankYou = params.rating >= 4
    ? "Thanks for your feedback! We're glad you had a great experience. See you next time!"
    : "Thanks for your feedback. We're sorry it wasn't perfect — we'll work on improving. Is there anything specific we can do better?"
  await sendMessage(params.customerPhone, thankYou)
  return { handled: true }
}
