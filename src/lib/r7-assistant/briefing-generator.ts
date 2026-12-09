// src/lib/r7-assistant/briefing-generator.ts
//
// R7 Personal Assistant — Phase 1B: Daily Briefing Generator.
//
// Generates the LLM-powered daily briefing for the owner. Uses the
// cross-vertical context builder to load business data, then calls the
// LLM (simpleChat from src/lib/ai.ts — Gemini Flash for cost efficiency)
// to generate a concise WhatsApp message with yesterday's summary, alerts,
// insights, TODO items, staff status, and khaata status.
//
// The briefing is sent daily at 9 AM IST via the cron endpoint, or on
// demand when the owner sends "brief me" via WhatsApp.

import { db } from "@/lib/db"
import { sendMessage, sendRichResponse } from "@/lib/whatsapp-service"
import { simpleChat } from "@/lib/ai"
import { formatINR } from "@/lib/kirana-upi"
import { buildR7BriefingContext, type R7BriefingContext } from "./context-builder"
import { getR7VerticalConfig } from "./vertical-configs"

// ─── Types ───────────────────────────────────────────────────────────────────

export interface R7BriefingResult {
  text: string
  json: string
}

// ─── Main function ───────────────────────────────────────────────────────────

export async function generateDailyBriefing(tenantId: string): Promise<R7BriefingResult> {
  // 1. Load the context
  const context = await buildR7BriefingContext(tenantId)
  const config = getR7VerticalConfig(context.businessType)

  // 2. Load the owner's preferred language — Phase 5 deep validation:
  // use R7OwnerPreferences.preferredLanguage (updated by the learning service)
  // instead of AiEmployeeRoleConfig.preferredLanguage (R1's shared override)
  let language = "en"
  try {
    const { getBriefingLanguage } = await import("./multilingual")
    language = await getBriefingLanguage(tenantId)
  } catch {}

  // 3. Compose Phase 5/6 modules into the briefing data (deep validation)
  // Staff performance (Phase 5)
  let staffPerformance = ""
  try {
    const { formatStaffPerformanceForBriefing } = await import("./staff-coordinator")
    staffPerformance = await formatStaffPerformanceForBriefing(tenantId, context.businessType)
  } catch {}

  // Compliance TODO (Phase 5)
  let complianceTodo = ""
  try {
    const { formatComplianceForBriefing } = await import("./compliance-tracker")
    complianceTodo = await formatComplianceForBriefing(tenantId)
  } catch {}

  // Market trends (Phase 5)
  let marketTrends = ""
  try {
    const { formatMarketTrendsForBriefing } = await import("./competitor-monitor")
    marketTrends = await formatMarketTrendsForBriefing(tenantId)
  } catch {}

  // Learning personalization suffix (Phase 5)
  let personalizationSuffix = ""
  try {
    const { getBriefingPersonalizationSuffix } = await import("./learning-service")
    personalizationSuffix = await getBriefingPersonalizationSuffix(tenantId)
  } catch {}

  // Pending in briefing (Phase 3 — batched proactive alerts)
  let pendingAlerts = ""
  try {
    const pendingLogs = await db.aiActionLog.findMany({
      where: { tenantId, roleId: "R7", actionType: "pending_in_briefing" },
      orderBy: { createdAt: "desc" },
      take: 5,
    })
    if (pendingLogs.length > 0) {
      pendingAlerts = `\n📋 Pending Alerts:\n`
      for (const log of pendingLogs) {
        try {
          const trace = log.reasoningTrace ? JSON.parse(log.reasoningTrace) : {}
          pendingAlerts += `• ${trace.alertText || log.result || "Pending alert"}\n`
        } catch {}
      }
    }
    // Clear the pending_in_briefing rows after including them
    await db.aiActionLog.deleteMany({
      where: { tenantId, roleId: "R7", actionType: "pending_in_briefing" },
    }).catch(() => {})
  } catch {}

  // 4. Build the LLM prompt using the multilingual module (Phase 6)
  let systemPrompt: string
  try {
    const { buildBriefingLLMPrompt } = await import("./multilingual")
    systemPrompt = buildBriefingLLMPrompt(language, context.businessType, context.businessName)
  } catch {
    // Fallback to the original hardcoded prompt
    systemPrompt = `You are the Personal Assistant to a ${context.businessType} business owner. Generate a concise daily briefing in ${language}. Use the data provided. Format it as a WhatsApp message with emojis. Include: ✅ yesterday's summary, ⚠️ urgent items with action suggestions, 📈 insights, 📋 TODO items, 👨‍🔧 staff status, 🏦 khaata status (if applicable). Keep it under 500 characters. Use ₹ for amounts. Use Indian number formatting (lakh/crore where appropriate).

Business context: ${config.systemContext}`
  }
  // Append the learning personalization suffix
  systemPrompt += personalizationSuffix

  const userPrompt = `Here is today's business data:

${JSON.stringify({
  businessName: context.businessName,
  businessType: context.businessType,
  yesterdayRevenue: context.yesterdayRevenue,
  yesterdayOrders: context.yesterdayOrderCount,
  newCustomers: context.yesterdayNewCustomers,
  appointments: context.todayAppointments,
  reservations: context.todayReservations,
  batches: context.todayBatches,
  lowStockItems: context.lowStockItems,
  khaataSummary: context.khaataSummary,
  expiringItems: context.expiringItems,
  gstDueDate: context.gstDueDate,
  staffOnLeave: context.staffOnLeave,
  topProducts: context.topProducts,
  churnRiskCustomers: context.churnRiskCustomers,
  upcomingFestival: context.upcomingFestival,
  r1Conversations: context.r1YesterdayConversations,
  r1Escalations: context.r1YesterdayEscalations,
}, null, 2)}

${staffPerformance ? `\n${staffPerformance}` : ""}
${complianceTodo ? `\n${complianceTodo}` : ""}
${marketTrends ? `\n${marketTrends}` : ""}
${pendingAlerts}

Generate the daily briefing now. Start with 📊.`

  // 5. Call the LLM
  let briefingText: string
  try {
    briefingText = await simpleChat(systemPrompt, userPrompt)
  } catch (e: any) {
    console.error("[r7-briefing] LLM call failed, using fallback:", e?.message || e)
    briefingText = generateFallbackBriefing(context)
  }

  // 6. Post-process
  briefingText = briefingText.trim()
  if (briefingText.length > 1024) {
    briefingText = briefingText.slice(0, 1020) + "…"
  }
  if (!briefingText.startsWith("📊")) {
    briefingText = "📊 " + briefingText
  }

  // 7. Build structured JSON
  const briefingJson = JSON.stringify({
    revenue: context.yesterdayRevenue,
    orders: context.yesterdayOrderCount,
    newCustomers: context.yesterdayNewCustomers,
    alerts: context.lowStockItems.map((i) => ({ type: "low_stock", name: i.name, stock: i.stock })),
    khaata: context.khaataSummary,
    insights: context.topProducts.map((p) => ({ type: "top_product", name: p.name, revenue: p.revenue })),
    todo: context.gstDueDate ? [{ type: "gst", dueDate: context.gstDueDate.toISOString() }] : [],
    staff: context.staffOnLeave,
    festival: context.upcomingFestival,
    staffPerformance: staffPerformance ? true : false,
    complianceTodo: complianceTodo ? true : false,
    marketTrends: marketTrends ? true : false,
    pendingAlerts: pendingAlerts ? true : false,
    language,
  })

  // 8. Record the AI cost in AiActionLog (Phase 6 deep validation: ROI tracking)
  try {
    await db.aiActionLog.create({
      data: {
        tenantId,
        roleId: "R7",
        actionType: "briefing_acknowledged",
        behaviorMode: "automated",
        authorityTier: "autonomous",
        reasoningTrace: JSON.stringify({
          aiCost: 0.02, // estimated cost per LLM call (Gemini Flash ~$0.02)
          language,
        }),
        result: `Daily briefing generated (${briefingText.length} chars, language=${language})`,
        duration: 0,
      },
    })
  } catch {}

  return { text: briefingText, json: briefingJson }
}

// ─── Send briefing via WhatsApp ──────────────────────────────────────────────

export async function sendDailyBriefing(tenantId: string): Promise<{ sent: boolean; briefingText: string }> {
  const briefing = await generateDailyBriefing(tenantId)
  const context = await buildR7BriefingContext(tenantId)

  if (!context.ownerPhone) {
    console.warn(`[r7-briefing] No ownerPhone for tenant ${tenantId} — skipping WhatsApp send`)
    return { sent: false, briefingText: briefing.text }
  }

  // Build action buttons for urgent items
  const buttons: Array<{ label: string; action: string }> = []
  if (context.lowStockItems.length > 0) {
    buttons.push({ label: "Reorder Stock", action: `r7_action:reorder` })
  }
  if (context.khaataSummary.overdueCount > 0) {
    buttons.push({ label: "Send Khaata Reminders", action: `r7_action:khaata_remind` })
  }
  if (context.gstDueDate && daysUntil(context.gstDueDate) <= 7) {
    buttons.push({ label: "Review GST", action: `r7_action:gst_review` })
  }
  if (context.upcomingFestival) {
    buttons.push({ label: "Prepare Festival Promo", action: `r7_action:festival_prep` })
  }

  // Send via WhatsApp
  if (buttons.length > 0) {
    try {
      await sendRichResponse(
        context.ownerPhone,
        {
          text: briefing.text,
          rich: [{ type: "buttons", title: "Actions", buttons: buttons.slice(0, 3) }],
        },
        tenantId,
      )
    } catch (e: any) {
      console.error("[r7-briefing] sendRichResponse failed, falling back to sendMessage:", e?.message || e)
      await sendMessage(context.ownerPhone, briefing.text)
    }
  } else {
    await sendMessage(context.ownerPhone, briefing.text)
  }

  // Write to R7BriefingHistory
  await db.r7BriefingHistory.create({
    data: {
      tenantId,
      briefingDate: new Date(),
      briefingText: briefing.text,
      briefingJson: briefing.json,
      language: "en",
    },
  }).catch((e: any) => {
    console.error("[r7-briefing] Failed to write R7BriefingHistory:", e?.message || e)
  })

  // Update Tenant.r7LastBriefingAt
  await db.tenant.update({
    where: { id: tenantId },
    data: { r7LastBriefingAt: new Date() },
  }).catch((e: any) => {
    console.error("[r7-briefing] Failed to update r7LastBriefingAt:", e?.message || e)
  })

  return { sent: true, briefingText: briefing.text }
}

// ─── Fallback briefing (no LLM) ──────────────────────────────────────────────

function generateFallbackBriefing(context: R7BriefingContext): string {
  let msg = `📊 Good morning! Here's your briefing for ${context.businessName}:\n\n`

  msg += `✅ Yesterday: ${formatINR(context.yesterdayRevenue)} revenue, ${context.yesterdayOrderCount} orders, ${context.yesterdayNewCustomers} new customers\n`

  if (context.lowStockItems.length > 0) {
    msg += `⚠️ Low stock: ${context.lowStockItems.slice(0, 3).map((i) => `${i.name} (${i.stock})`).join(", ")}\n`
  }

  if (context.khaataSummary.totalOutstanding > 0) {
    msg += `🏦 Khaata: ${formatINR(context.khaataSummary.totalOutstanding)} outstanding, ${context.khaataSummary.overdueCount} overdue\n`
  }

  if (context.gstDueDate) {
    const days = daysUntil(context.gstDueDate)
    if (days <= 7) {
      msg += `📋 GST due in ${days} days\n`
    }
  }

  if (context.upcomingFestival) {
    msg += `📈 ${context.upcomingFestival.name} in ${context.upcomingFestival.daysUntil} days\n`
  }

  if (context.staffOnLeave.length > 0) {
    msg += `👨‍🔧 On leave: ${context.staffOnLeave.map((s) => s.name).join(", ")}\n`
  }

  msg += `\nR1 handled ${context.r1YesterdayConversations} conversations, ${context.r1YesterdayEscalations} escalated.`

  return msg
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function daysUntil(date: Date): number {
  return Math.floor((date.getTime() - Date.now()) / (24 * 60 * 60 * 1000))
}
