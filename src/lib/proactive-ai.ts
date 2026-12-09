// Proactive AI Service — Recommendations + Daily Insights + AI Content Generation.
// Part of the AI Employee vision (Prompt 02).
//
// This module uses z-ai-web-dev-sdk for all AI text generation:
//   - generateRecommendations(tenantId, customerId)
//       Analyzes a customer's order history, visit patterns, and segment, then
//       asks the LLM to produce 1-3 personalized product/service suggestions
//       with human-readable messages ready to send on WhatsApp.
//
//   - generateDailyInsight(tenantId)
//       Pulls the last 24 hours of orders + queries + customer signups, asks
//       the LLM to write a daily business report (best seller, trends, alerts).
//
//   - generateContent(type, context)
//       Generates broadcast-ready copy for 4 content types:
//         • daily_special   — "Today's special: Gajar ka Halwa ₹80. Order now!"
//         • festival_greeting — "Happy Diwali! 20% off sweets till Sunday."
//         • birthday        — "Happy Birthday Priya! Have a free dessert on us."
//         • promo           — generic promotional copy
//       Uses industry-specific context so the tone matches the business.

import ZAI from "z-ai-web-dev-sdk"
import { db } from "./db"
import { logEvent } from "./api-helpers"
import { trackContentGeneration } from "./usage-tracker"
import { trackAiUsage } from "./usage-service-v2"

let zaiInstance: Awaited<ReturnType<typeof ZAI.create>> | null = null
async function getZai() {
  if (!zaiInstance) zaiInstance = await ZAI.create()
  return zaiInstance
}

// ─── Recommendation types ─────────────────────────────────────────────────────
export interface Recommendation {
  type: string            // "product" | "service" | "followup" | "upsell"
  title: string
  message: string         // ready-to-send WhatsApp text (plain, <1500 chars)
  priority: "low" | "medium" | "high"
  reason: string          // why the AI suggested this
  actionData?: Record<string, unknown> // optional payload for downstream systems
}

export interface RecommendationResult {
  customerId: string
  customerName: string | null
  segment: string
  recommendations: Recommendation[]
  generatedAt: Date
}

// ─── Daily Insight types ──────────────────────────────────────────────────────
export interface DailyInsightResult {
  reportId: string
  period: string
  content: string
  metrics: Record<string, number | string>
  highlights: string[]
}

// ─── AI Content Generation types ─────────────────────────────────────────────
// 13 content types total (vision §B spec). The original 4 (daily_special,
// festival_greeting, birthday, promo) are kept; 9 new types added in Task 54
// (G-7): weekly_summary, monthly_report, daily_briefing, customer_winback,
// stock_alert, service_reminder, appointment_confirmation, lead_followup,
// review_request.
export type ContentType =
  | "daily_special"
  | "festival_greeting"
  | "birthday"
  | "promo"
  // ─── 9 new types (Task 54 / G-7) ─────────────────────────────────────────
  | "weekly_summary"          // recap of last 7 days for the owner
  | "monthly_report"          // month-end business report for the owner
  | "daily_briefing"          // morning owner briefing (today's agenda + alerts)
  | "customer_winback"        // "we miss you" win-back broadcast for at-risk/churned
  | "stock_alert"             // low-stock broadcast for the owner or staff
  | "service_reminder"        // service-due reminder to a customer
  | "appointment_confirmation"// confirm an appointment / reservation / site-visit
  | "lead_followup"           // follow-up message to a captured lead
  | "review_request"          // post-purchase Google review request

export interface ContentGenerationContext {
  tenantId: string
  businessName: string
  businessType: string
  city?: string | null
  contentType: ContentType
  // Optional context: e.g. for daily_special — the actual menu item + price;
  // for festival_greeting — festival name + discount; for birthday — customer name.
  payload?: Record<string, any>
  preferredLanguage?: string // "en" | "hi" | etc. (default: "en" with Hinglish allowed)
}

export interface GeneratedContent {
  type: ContentType
  message: string
  language: string
  variations: string[]      // up to 3 alternative phrasings
  generatedAt: Date
}

// ════════════════════════════════════════════════════════════════════════════
// 1. CUSTOMER RECOMMENDATIONS
// ════════════════════════════════════════════════════════════════════════════
export async function generateRecommendations(
  tenantId: string,
  customerId: string
): Promise<RecommendationResult> {
  const customer = await db.customer.findUnique({
    where: { id: customerId },
    include: {
      orderEvents: {
        where: { status: "completed" },
        orderBy: { createdAt: "desc" },
        take: 20,
        select: { id: true, items: true, totalAmount: true, createdAt: true, channel: true },
      },
    },
  })
  if (!customer) throw new Error("Customer not found")

  const tenant = await db.tenant.findUnique({
    where: { id: tenantId },
    select: { id: true, name: true, businessType: true, city: true },
  })
  if (!tenant) throw new Error("Tenant not found")

  // Build order history summary
  const orderSummaries = customer.orderEvents.map((o) => {
    let items: any[] = []
    try { items = JSON.parse(o.items) } catch {}
    return {
      date: o.createdAt.toISOString().slice(0, 10),
      amount: o.totalAmount,
      items: items.map((i: any) => `${i.name} x${i.qty} @ ₹${i.price}`).join(", "),
      channel: o.channel,
    }
  })

  // Top items across history
  const itemFreq: Record<string, { qty: number; revenue: number; lastDate: string }> = {}
  for (const o of customer.orderEvents) {
    let items: any[] = []
    try { items = JSON.parse(o.items) } catch {}
    for (const it of items) {
      const key = String(it.name || "unknown")
      if (!itemFreq[key]) itemFreq[key] = { qty: 0, revenue: 0, lastDate: "" }
      itemFreq[key].qty += Number(it.qty || 0)
      itemFreq[key].revenue += Number(it.price || 0) * Number(it.qty || 0)
      const d = o.createdAt.toISOString().slice(0, 10)
      if (d > itemFreq[key].lastDate) itemFreq[key].lastDate = d
    }
  }
  const topItems = Object.entries(itemFreq)
    .map(([name, v]) => ({ name, ...v }))
    .sort((a, b) => b.qty - a.qty)
    .slice(0, 5)

  // Days since last order
  const lastOrder = customer.orderEvents[0]
  const daysSinceLastOrder = lastOrder
    ? Math.floor((Date.now() - lastOrder.createdAt.getTime()) / (1000 * 60 * 60 * 24))
    : null

  // Pull recent products/menu items the customer has NOT bought yet (for "try this" recs)
  let unboughtProducts: { name: string; price: number; category?: string }[] = []
  try {
    if (tenant.businessType === "restaurant") {
      const menu = await db.restMenuItem.findMany({
        where: { tenantId, isAvailable: true },
        take: 8,
        select: { name: true, price: true, category: true },
      })
      unboughtProducts = menu.filter((m) => !itemFreq[m.name])
    } else if (tenant.businessType === "medical_store") {
      const drugs = await db.medDrug.findMany({
        where: { tenantId, isAvailable: true },
        take: 8,
        select: { name: true, price: true, category: true },
      })
      unboughtProducts = drugs.filter((d) => !itemFreq[d.name])
    } else if (tenant.businessType === "electronics") {
      const products = await db.elecProduct.findMany({
        where: { tenantId, isAvailable: true },
        take: 8,
        select: { name: true, price: true, category: true },
      })
      unboughtProducts = products.filter((p) => !itemFreq[p.name])
    } else if (tenant.businessType === "salon") {
      const services = await db.salonService.findMany({
        where: { tenantId, isAvailable: true },
        take: 8,
        select: { name: true, price: true, category: true },
      })
      unboughtProducts = services.map((s) => ({ name: s.name, price: s.price, category: (s as any).category }))
    }
  } catch (e) {
    console.error("[proactive-ai] failed to load unbought products:", e)
  }

  // Build LLM prompt
  const prompt = `You are a proactive AI employee for "${tenant.name}" (${tenant.businessType} business in ${tenant.city || "India"}).
Your job: produce 1-3 personalized product/service recommendations for this customer, with messages ready to send on WhatsApp.

CUSTOMER PROFILE:
- Name: ${customer.name || "Unknown"}
- Phone: ${customer.phone || "N/A"}
- Segment: ${customer.segment}
- Lifetime value: ₹${customer.lifetimeValue.toFixed(0)}
- Total orders: ${customer.totalOrders}
- Average order value: ₹${customer.averageOrderValue.toFixed(0)}
- Visit count: ${customer.visitCount}
- Days since last order: ${daysSinceLastOrder ?? "N/A"}
- Churn risk score: ${customer.churnRiskScore.toFixed(0)} / 100 (higher = more likely to churn)
${customer.nextPurchasePredictedAt ? `- Predicted next purchase: ${customer.nextPurchasePredictedAt.toISOString().slice(0, 10)}` : ""}

ORDER HISTORY (most recent first, max 20):
${orderSummaries.length === 0 ? "(no completed orders yet)" : orderSummaries.map((o) => `  - ${o.date} | ₹${o.amount} | ${o.items}`).join("\n")}

TOP ITEMS THIS CUSTOMER BUYS:
${topItems.length === 0 ? "(none yet)" : topItems.map((t) => `  - ${t.name}: ${t.qty}× (₹${t.revenue.toFixed(0)}), last bought ${t.lastDate}`).join("\n")}

UNBOUGHT ITEMS IN STOCK (suggest one of these):
${unboughtProducts.length === 0 ? "(none available)" : unboughtProducts.map((p) => `  - ${p.name} ₹${p.price}${p.category ? ` (${p.category})` : ""}`).join("\n")}

BUSINESS TYPE-SPECIFIC GUIDANCE:
${getIndustryRecGuidance(tenant.businessType, customer.segment, daysSinceLastOrder)}

Generate 1-3 recommendations as a JSON array. Each recommendation:
{
  "type": "product" | "service" | "followup" | "upsell",
  "title": "short headline (max 60 chars)",
  "message": "WhatsApp-ready text, plain text only, max 1500 chars, use ₹ for rupees, no markdown, no URLs. Personalized with customer name where appropriate. Friendly Indian-English tone (Hinglish OK if customer name suggests Hindi speaker).",
  "priority": "low" | "medium" | "high",
  "reason": "why you picked this recommendation for this customer (1-2 sentences)",
  "actionData": { ... optional structured payload like {productId, price, suggestedTime} ... }
}

RULES:
- NEVER invent products not in the stock list above (use real names + prices).
- For at_risk / churned customers: lead with a "we miss you" followup + discount suggestion.
- For vip customers: lead with an exclusive / new-arrival upsell.
- For new customers: lead with their most-bought item's complement.
- Keep messages warm and authentic — not pushy sales speak.
- Return ONLY the JSON array, no other text.`

  let recommendations: Recommendation[] = []
  try {
    const zai = await getZai()
    const completion = await zai.chat.completions.create({
      messages: [
        { role: "assistant", content: "You are a proactive AI employee generating personalized customer recommendations. Respond with ONLY valid JSON." },
        { role: "user", content: prompt },
      ],
      thinking: { type: "disabled" },
    })
    const responseText = completion.choices[0]?.message?.content || "[]"
    const jsonMatch = responseText.match(/\[[\s\S]*\]/)
    const jsonStr = jsonMatch ? jsonMatch[0] : responseText
    recommendations = JSON.parse(jsonStr) as Recommendation[]
  } catch (err) {
    console.error("[proactive-ai] generateRecommendations LLM call failed:", err)
    // Fallback: deterministic recommendations based on segment + churn risk
    recommendations = generateFallbackRecommendations(customer, topItems, unboughtProducts, daysSinceLastOrder, tenant.businessType)
  }

  // Cap to 3 recs
  recommendations = recommendations.slice(0, 3)

  // Persist each as an AiActionProposal (pending approval)
  const saved: any[] = []
  for (const rec of recommendations) {
    const proposal = await db.aiActionProposal.create({
      data: {
        tenantId,
        proposalType: "recommendation",
        title: rec.title,
        description: rec.reason,
        actionData: JSON.stringify({
          ...rec,
          customerId: customer.id,
          customerName: customer.name,
          customerPhone: customer.phone,
        }),
        status: "pending",
        autonomyTier: 2,
        priority: rec.priority || "medium",
      },
    })
    saved.push(proposal)
  }

  await logEvent({
    tenantId,
    eventType: "session_started",
    properties: {
      action: "ai_recommendations_generated",
      customerId,
      count: recommendations.length,
      segment: customer.segment,
    },
  }).catch(() => {})

  return {
    customerId: customer.id,
    customerName: customer.name,
    segment: customer.segment,
    recommendations,
    generatedAt: new Date(),
  }
}

function getIndustryRecGuidance(businessType: string, segment: string, daysSinceLastOrder: number | null): string {
  if (segment === "churned" || segment === "at_risk") {
    return "- Lead with a 'we miss you' message + a win-back discount (10-15% off next purchase).\n- Tone: warm, no guilt trip."
  }
  switch (businessType) {
    case "restaurant":
      return "- Suggest a complementary dish (e.g. dal makhni + butter naan combo).\n- Mention today's special if available.\n- Tone: warm, food-loving."
    case "medical_store":
      return "- Suggest a refill of a chronic med, OR a complementary OTC vitamin.\n- NEVER prescribe — only suggest an existing stock item.\n- Tone: caring, professional."
    case "electronics":
      return "- Suggest an accessory or extended warranty for a recently-purchased product.\n- Mention trade-in offers if any.\n- Tone: helpful, value-focused."
    case "salon":
      return "- Suggest a complementary service (e.g. facial after haircut) or a seasonal offer.\n- Mention stylist availability.\n- Tone: friendly, beauty-focused."
      return "- Suggest a mock test / additional batch / parent-teacher follow-up.\n- Tone: motivating, parent-aware."
    case "auto_service":
      return "- Suggest a service-due reminder (oil change, tyre rotation) or AMC upgrade.\n- Tone: trustworthy, mechanic-friendly."
    case "retail":
      return "- Suggest a fast-moving product they haven't bought recently.\n- Mention bulk discount for kirana customers.\n- Tone: friendly, value-focused."
    default:
      return "- Suggest a complementary or seasonal product.\n- Tone: friendly, professional."
  }
}

function generateFallbackRecommendations(
  customer: any,
  topItems: { name: string; qty: number; revenue: number; lastDate: string }[],
  unboughtProducts: { name: string; price: number; category?: string }[],
  daysSinceLastOrder: number | null,
  businessType: string
): Recommendation[] {
  const recs: Recommendation[] = []
  const firstName = customer.name?.split(" ")[0] || "there"

  // 1. Win-back for at-risk customers
  if ((daysSinceLastOrder ?? 0) > 30 || customer.churnRiskScore >= 50) {
    recs.push({
      type: "followup",
      title: "We miss you — 10% off",
      message: `Hi ${firstName}! It's been a while since your last visit. Here's 10% off your next order as a welcome-back treat. Just reply to this message to claim.`,
      priority: "high",
      reason: `Days since last order: ${daysSinceLastOrder}. Churn risk: ${customer.churnRiskScore.toFixed(0)}/100.`,
      actionData: { discountPercent: 10, validDays: 7 },
    })
  }

  // 2. Most-bought item refill/repurchase
  if (topItems.length > 0) {
    const top = topItems[0]
    recs.push({
      type: "product",
      title: `Refill ${top.name}`,
      message: `Hi ${firstName}, based on your past orders, you usually buy ${top.name}. Would you like to reorder? Reply YES to confirm.`,
      priority: "medium",
      reason: `"${top.name}" is the customer's most-bought item (${top.qty}× total).`,
      actionData: { productName: top.name, lastBought: top.lastDate },
    })
  }

  // 3. New product suggestion
  if (unboughtProducts.length > 0) {
    const prod = unboughtProducts[0]
    recs.push({
      type: "upsell",
      title: `New: ${prod.name}`,
      message: `Hi ${firstName}, we just got ${prod.name} in stock at ₹${prod.price}. Would you like to try it? Reply YES for a quick order.`,
      priority: "low",
      reason: `Customer hasn't bought "${prod.name}" before; it's a high-margin in-stock item.`,
      actionData: { productName: prod.name, price: prod.price },
    })
  }

  return recs.length > 0 ? recs : [{
    type: "followup",
    title: "Hello from us",
    message: `Hi ${firstName}, just checking in! How can we help you today? Reply to this message.`,
    priority: "low",
    reason: "No prior orders or stock data available; defaulting to friendly followup.",
  }]
}

// ════════════════════════════════════════════════════════════════════════════
// 2. DAILY INSIGHT REPORT
// ════════════════════════════════════════════════════════════════════════════
export async function generateDailyInsight(tenantId: string): Promise<DailyInsightResult> {
  const now = new Date()
  const startOfDay = new Date(now)
  startOfDay.setHours(0, 0, 0, 0)
  const yesterday = new Date(startOfDay)
  yesterday.setDate(yesterday.getDate() - 1)

  const tenant = await db.tenant.findUnique({
    where: { id: tenantId },
    select: { id: true, name: true, businessType: true, city: true },
  })
  if (!tenant) throw new Error("Tenant not found")

  // Pull last 24h metrics
  const [
    ordersToday,
    ordersYesterday,
    totalRevenueToday,
    totalRevenueYesterday,
    newCustomersToday,
    topItemsAgg,
    queryCount,
    broadcastsSentToday,
    remindersDispatchedToday,
    atRiskCustomers,
  ] = await Promise.all([
    db.orderEvent.count({ where: { tenantId, createdAt: { gte: yesterday } } }),
    db.orderEvent.count({
      where: { tenantId, createdAt: { gte: new Date(yesterday.getTime() - 86400000), lt: yesterday } },
    }),
    db.orderEvent.aggregate({ where: { tenantId, createdAt: { gte: yesterday } }, _sum: { totalAmount: true } }),
    db.orderEvent.aggregate({
      where: { tenantId, createdAt: { gte: new Date(yesterday.getTime() - 86400000), lt: yesterday } },
      _sum: { totalAmount: true },
    }),
    db.customer.count({ where: { tenantId, createdAt: { gte: yesterday } } }),
    // Top items: parse items JSON per order, aggregate
    db.orderEvent.findMany({
      where: { tenantId, createdAt: { gte: yesterday } },
      select: { items: true, totalAmount: true },
    }),
    db.analyticsEvent.count({
      where: { tenantId, eventType: "query_answered", createdAt: { gte: yesterday } },
    }),
    db.broadcastRecipient.count({
      where: { broadcast: { tenantId }, status: "sent", sentAt: { gte: yesterday } },
    }),
    db.reminderDispatch.count({
      where: { tenantId, status: "sent", sentAt: { gte: yesterday } },
    }),
    db.customer.count({ where: { tenantId, churnRiskScore: { gte: 50 } } }),
  ])

  // Aggregate item frequencies
  const itemFreq: Record<string, { qty: number; revenue: number }> = {}
  for (const o of topItemsAgg) {
    let items: any[] = []
    try { items = JSON.parse(o.items) } catch {}
    for (const it of items) {
      const key = String(it.name || "unknown")
      if (!itemFreq[key]) itemFreq[key] = { qty: 0, revenue: 0 }
      itemFreq[key].qty += Number(it.qty || 0)
      itemFreq[key].revenue += Number(it.price || 0) * Number(it.qty || 0)
    }
  }
  const topSellers = Object.entries(itemFreq)
    .map(([name, v]) => ({ name, ...v }))
    .sort((a, b) => b.qty - a.qty)
    .slice(0, 5)

  // Inventory alerts (low-stock items)
  let inventoryAlerts: string[] = []
  try {
    if (tenant.businessType === "medical_store") {
      const low = await db.medDrug.findMany({
        where: { tenantId, stockQuantity: { lte: db.medDrug.fields.reorderLevel } },
        take: 10, select: { name: true, stockQuantity: true, reorderLevel: true },
      })
      inventoryAlerts = low.map((d) => `${d.name} — ${d.stockQuantity} units left (reorder at ${d.reorderLevel})`)
    } else if (tenant.businessType === "electronics") {
      const low = await db.elecProduct.findMany({
        where: { tenantId, stockQuantity: { lte: db.elecProduct.fields.reorderLevel } },
        take: 10, select: { name: true, stockQuantity: true, reorderLevel: true },
      })
      inventoryAlerts = low.map((p) => `${p.name} — ${p.stockQuantity} units left (reorder at ${p.reorderLevel})`)
    } else if (tenant.businessType === "restaurant") {
      const low = await db.restMenuItem.findMany({
        where: { tenantId, isAvailable: true },
        take: 10, select: { name: true },
      })
      // Stub — restaurant menu doesn't have stockQuantity field
      inventoryAlerts = []
    }
  } catch (e) {
    console.error("[proactive-ai] inventory alert fetch failed:", e)
  }

  const revToday = totalRevenueToday._sum.totalAmount || 0
  const revYesterday = totalRevenueYesterday._sum.totalAmount || 0
  const revDelta = revYesterday > 0 ? ((revToday - revYesterday) / revYesterday) * 100 : 0

  const metrics = {
    orders_today: ordersToday,
    orders_yesterday: ordersYesterday,
    revenue_today: revToday,
    revenue_yesterday: revYesterday,
    revenue_delta_pct: Number(revDelta.toFixed(1)),
    new_customers_today: newCustomersToday,
    queries_today: queryCount,
    broadcasts_sent_today: broadcastsSentToday,
    reminders_dispatched_today: remindersDispatchedToday,
    at_risk_customers: atRiskCustomers,
  }

  // Build LLM prompt
  const prompt = `You are the AI Employee for "${tenant.name}" (${tenant.businessType} business in ${tenant.city || "India"}).
Generate a concise daily business insight report for yesterday + today so far.

METRICS (last 24 hours):
- Orders today: ${ordersToday} (yesterday: ${ordersYesterday})
- Revenue today: ₹${revToday.toFixed(0)} (yesterday: ₹${revYesterday.toFixed(0)} → ${revDelta >= 0 ? "+" : ""}${revDelta.toFixed(1)}%)
- New customers today: ${newCustomersToday}
- WhatsApp customer queries answered: ${queryCount}
- Broadcasts sent: ${broadcastsSentToday}
- Reminder messages dispatched: ${remindersDispatchedToday}
- At-risk customers (churn risk ≥ 50): ${atRiskCustomers}

TOP-SELLING ITEMS (last 24h):
${topSellers.length === 0 ? "(no sales recorded)" : topSellers.map((t) => `  - ${t.name}: ${t.qty} units (₹${t.revenue.toFixed(0)})`).join("\n")}

INVENTORY ALERTS (low stock):
${inventoryAlerts.length === 0 ? "(none)" : inventoryAlerts.map((a) => `  - ${a}`).join("\n")}

Write a 6-10 sentence report in plain text (no markdown) covering:
1. Today's revenue + comparison with yesterday (state the % delta).
2. Best-selling item + how many units.
3. Customer trends: new signups, repeat orders, at-risk count.
4. Inventory alerts — list any low-stock items with suggested reorder.
5. ONE actionable recommendation for tomorrow (e.g. "broadcast a refill reminder to the 4 at-risk chronic patients").

Tone: business-owner friendly, no fluff. Use ₹ for rupees.`

  let content = ""
  try {
    const zai = await getZai()
    const completion = await zai.chat.completions.create({
      messages: [
        { role: "assistant", content: "You are a business intelligence assistant for Indian MSMEs. Write concise, actionable daily insight reports. Plain text only." },
        { role: "user", content: prompt },
      ],
      thinking: { type: "disabled" },
    })
    content = completion.choices[0]?.message?.content || "Daily insight unavailable."
    content = content.replace(/\*\*/g, "").replace(/^#{1,6}\s+/gm, "").trim()
  } catch (err) {
    console.error("[proactive-ai] generateDailyInsight LLM call failed:", err)
    // Fallback deterministic report
    content = `Daily Report for ${tenant.name} (${now.toISOString().slice(0, 10)}):
Orders today: ${ordersToday} (yesterday ${ordersYesterday}). Revenue ₹${revToday.toFixed(0)} vs ₹${revYesterday.toFixed(0)} (${revDelta >= 0 ? "+" : ""}${revDelta.toFixed(1)}%).
New customers: ${newCustomersToday}. At-risk customers: ${atRiskCustomers}.
${topSellers[0] ? `Best seller: ${topSellers[0].name} (${topSellers[0].qty} units).` : "No sales recorded in last 24h."}
${inventoryAlerts.length > 0 ? `Inventory alerts: ${inventoryAlerts.join("; ")}.` : "Inventory: all items in stock."}
Recommendation: ${atRiskCustomers > 0 ? `send win-back broadcast to ${atRiskCustomers} at-risk customers.` : "maintain current operations."}`
  }

  // Parse highlights — pull lines that start with a number or "Best"
  const highlights = content
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && (l.length < 200))
    .slice(0, 5)

  const period = now.toISOString().slice(0, 10)

  // Persist
  const report = await db.insightReport.create({
    data: {
      tenantId,
      reportType: "daily",
      content,
      metrics: JSON.stringify(metrics),
      highlights: JSON.stringify(highlights),
      period,
    },
  })

  // Also log as an AI action proposal (so it shows up in the approvals queue)
  await db.aiActionProposal.create({
    data: {
      tenantId,
      proposalType: "insight",
      title: `Daily Insight — ${period}`,
      description: content.slice(0, 200) + (content.length > 200 ? "…" : ""),
      actionData: JSON.stringify({ reportId: report.id, metrics, highlights }),
      status: "executed",
      autonomyTier: 1,
      priority: "medium",
      executedAt: new Date(),
      result: "Daily insight generated and stored.",
    },
  })

  await logEvent({
    tenantId,
    eventType: "session_started",
    properties: { action: "ai_daily_insight_generated", reportId: report.id, period },
  }).catch(() => {})

  return {
    reportId: report.id,
    period,
    content,
    metrics,
    highlights,
  }
}

// ════════════════════════════════════════════════════════════════════════════
// 3. AI CONTENT GENERATION (for broadcasts)
// ════════════════════════════════════════════════════════════════════════════
export async function generateContent(ctx: ContentGenerationContext): Promise<GeneratedContent> {
  const language = ctx.preferredLanguage || "en"
  const payload = ctx.payload || {}

  const prompt = buildContentPrompt(ctx, payload, language)

  let message = ""
  let variations: string[] = []
  try {
    const zai = await getZai()
    const completion = await zai.chat.completions.create({
      messages: [
        { role: "assistant", content: "You are a marketing copywriter for Indian MSMEs. Generate WhatsApp-broadcast-ready promotional copy. Plain text, no markdown, max 1500 chars. Use ₹ for rupees. Friendly, authentic Indian tone. NEVER prefix your lines with labels like 'Primary message:' or 'Variation:' — just write the messages directly, one per line, primary first then alternatives." },
        { role: "user", content: prompt },
      ],
      thinking: { type: "disabled" },
    })
    const raw = completion.choices[0]?.message?.content || ""
    let lines = raw.split("\n").map((l) => l.trim()).filter(Boolean)
    // Strip any leading label prefixes the AI added despite instructions
    lines = lines.map((l) => l.replace(/^(primary\s*(message|greeting|copy)?\s*[:\-]|variation\s*\d*\s*[:\-]|option\s*\d*\s*[:\-]|message\s*\d*\s*[:\-])\s*/i, ""))
                       .filter(Boolean)
    // First non-empty cleaned line = primary message; rest = variations
    message = lines[0] || "Today's special is here! Reply to order."
    variations = lines.slice(1, 4)
  } catch (err) {
    console.error("[proactive-ai] generateContent LLM call failed:", err)
    const fallback = buildFallbackContent(ctx, payload)
    message = fallback.message
    variations = fallback.variations
  }

  // Strip markdown
  message = message.replace(/\*\*/g, "").replace(/^#{1,6}\s+/gm, "").trim()
  variations = variations.map((v) => v.replace(/\*\*/g, "").replace(/^#{1,6}\s+/gm, "").trim())

  await logEvent({
    tenantId: ctx.tenantId,
    eventType: "session_started",
    properties: {
      action: "ai_content_generated",
      contentType: ctx.contentType,
      language,
      length: message.length,
    },
  }).catch(() => {})

  // ─── Usage tracking (Prompt P08) ────────────────────────────────────────
  // Increment the tenant's content_generation counter. Overage cost is
  // computed in the tracker and surfaced in the billing dashboard.
  try {
    await trackContentGeneration(ctx.tenantId, 1)
  } catch (e) {
    console.error("[proactive-ai] usage tracking failed:", e)
  }
  // Phase 9: also meter this LLM call against the unified ai_usage allowance.
  trackAiUsage(ctx.tenantId, 1).catch(() => {})

  return {
    type: ctx.contentType,
    message,
    language,
    variations,
    generatedAt: new Date(),
  }
}

function buildContentPrompt(ctx: ContentGenerationContext, payload: Record<string, any>, language: string): string {
  const langInstruction = language === "hi"
    ? "Write in Hindi (Devanagari script) with English brand/price words mixed in."
    : language === " hinglish"
    ? "Write in Hinglish (Roman-script Hindi + English)."
    : "Write in Indian English (Hinglish OK — common Hindi phrases like 'aaj', 'kya', 'plz' allowed)."

  switch (ctx.contentType) {
    case "daily_special":
      return `Generate a WhatsApp broadcast message for "${ctx.businessName}" (${ctx.businessType} in ${ctx.city || "India"}).
${langInstruction}

Context:
- Item name: ${payload.itemName || "today's special"}
- Price: ₹${payload.price || "N/A"}
- Description: ${payload.description || ""}
- Available for: ${payload.mealTime || "lunch & dinner"}

Write ONE primary message (1-2 sentences) that announces today's special with the price + a call to action (reply to order / call to book).
Then write 2 alternative shorter variations on the next lines.
Tone: warm, appetizing, no marketing-speak. Include 1 food emoji max.`
    case "festival_greeting":
      return `Generate a WhatsApp festival greeting + offer message for "${ctx.businessName}" (${ctx.businessType} in ${ctx.city || "India"}).
${langInstruction}

Context:
- Festival: ${payload.festivalName || "the festival"}
- Offer: ${payload.offer || "10% off all items"}
- Valid till: ${payload.validTill || "end of week"}

Write ONE primary greeting that:
1. Wishes the customer for the festival (use festival-specific greeting if known).
2. Mentions the offer briefly.
3. Calls to action (visit / reply to claim).
Then write 2 alternative shorter variations.
Tone: celebratory, warm, not pushy. Include 1 festive emoji max.`
    case "birthday":
      return `Generate a WhatsApp birthday message for a customer of "${ctx.businessName}" (${ctx.businessType} in ${ctx.city || "India"}).
${langInstruction}

Context:
- Customer name: ${payload.customerName || "there"}
- Birthday offer: ${payload.offer || "free dessert / 15% off"}
- Valid till: ${payload.validTill || "end of birthday week"}

Write ONE primary birthday message that:
1. Wishes happy birthday by name.
2. Mentions the birthday treat.
3. Calls to action (show this message at counter / reply to claim).
Then write 2 alternative variations.
Tone: personal, warm, like a friend remembering the birthday. Include 1 birthday emoji max.`
    case "promo":
    default:
      return `Generate a WhatsApp promotional broadcast message for "${ctx.businessName}" (${ctx.businessType} in ${ctx.city || "India"}).
${langInstruction}

Context:
- Promo title: ${payload.promoTitle || "Special offer"}
- Offer details: ${payload.offer || "discount on selected items"}
- Valid till: ${payload.validTill || "this Sunday"}

Write ONE primary promo message that:
1. Opens with a hook (urgency or value).
2. Lists the offer details.
3. Calls to action.
Then write 2 alternative variations.
Tone: value-focused, no hype. Include 1 emoji max.`

    // ─── 9 new content types (Task 54 / G-7) ────────────────────────────────
    case "weekly_summary":
      return `Generate a weekly business summary WhatsApp message from "${ctx.businessName}" (${ctx.businessType} in ${ctx.city || "India"}) to the OWNER.
${langInstruction}

Context (last 7 days):
- Total orders: ${payload.totalOrders ?? "N/A"}
- Total revenue: ₹${payload.totalRevenue ?? "N/A"}
- New customers: ${payload.newCustomers ?? "N/A"}
- Top item: ${payload.topItem || "N/A"}
- At-risk customers: ${payload.atRiskCustomers ?? "N/A"}
- Broadcasts sent: ${payload.broadcastsSent ?? 0}
- Reminders dispatched: ${payload.remindersDispatched ?? 0}

Write ONE primary message (3-5 sentences) that:
1. Opens with the week's revenue + comparison vs previous week if deltaPct provided.
2. Highlights the top-selling item and best customer trend.
3. Surfaces any anomaly (revenue drop, stock-out, churn spike) — be specific.
4. Closes with ONE actionable next step for the coming week.
Then write 2 alternative shorter variations.
Tone: business-analyst, concise, no fluff. Use ₹ for rupees.`

    case "monthly_report":
      return `Generate a monthly business report WhatsApp message from "${ctx.businessName}" (${ctx.businessType} in ${ctx.city || "India"}) to the OWNER.
${langInstruction}

Context (last 30 days):
- Month: ${payload.month || "this month"}
- Total orders: ${payload.totalOrders ?? "N/A"}
- Total revenue: ₹${payload.totalRevenue ?? "N/A"}
- Average order value: ₹${payload.avgOrderValue ?? "N/A"}
- New customers: ${payload.newCustomers ?? "N/A"}
- Repeat customers: ${payload.repeatCustomers ?? "N/A"}
- Churned customers: ${payload.churnedCustomers ?? "N/A"}
- Top 3 items: ${payload.topItems || "N/A"}
- Net promoter trend: ${payload.npsTrend || "N/A"}

Write ONE primary message (5-8 sentences) that:
1. Recaps the month's revenue + order count + AOV.
2. Highlights customer growth vs churn (net new paying customers).
3. Lists the top 3 items by units sold.
4. Calls out any month-over-month trend (positive or negative) — be specific.
5. Closes with ONE strategic recommendation for next month.
Then write 2 alternative shorter variations.
Tone: business-owner friendly, no jargon. Use ₹ for rupees.`

    case "daily_briefing":
      return `Generate a morning daily briefing WhatsApp message from "${ctx.businessName}" (${ctx.businessType} in ${ctx.city || "India"}) to the OWNER.
${langInstruction}

Context (today):
- Date: ${payload.date || "today"}
- Yesterday's revenue: ₹${payload.yesterdayRevenue ?? "N/A"}
- Yesterday's orders: ${payload.yesterdayOrders ?? "N/A"}
- Pending approvals: ${payload.pendingApprovals ?? 0}
- Pending reminders to dispatch: ${payload.pendingReminders ?? 0}
- Today's checklist items: ${payload.checklistItems ?? "none"}
- Staff on duty: ${payload.staffOnDuty || "N/A"}
- Low-stock alerts: ${payload.lowStockAlerts || "none"}
- At-risk customers needing follow-up: ${payload.atRiskFollowups ?? 0}

Write ONE primary message (4-6 sentences) that:
1. Greets the owner by name if available (else "Good morning!").
2. Summarises yesterday's headline metric (revenue + orders).
3. Lists today's open items (approvals, reminders, checklist, staff schedule).
4. Flags any urgent alert (low stock, churn spike, missing staff).
5. Ends with a single top priority for the day.
Then write 2 alternative shorter variations.
Tone: cheerful but business-like, like a Chief of Staff briefing. Use ₹ for rupees.`

    case "customer_winback":
      return `Generate a "we miss you" win-back WhatsApp message from "${ctx.businessName}" (${ctx.businessType} in ${ctx.city || "India"}) to a customer who hasn't visited in a while.
${langInstruction}

Context:
- Customer name: ${payload.customerName || "there"}
- Days since last visit: ${payload.daysSinceLastVisit ?? "a while"}
- Last order item: ${payload.lastOrderItem || "your last order"}
- Lifetime value: ₹${payload.lifetimeValue ?? "N/A"}
- Win-back offer: ${payload.offer || "10% off your next order"}
- Valid till: ${payload.validTill || "next 7 days"}

Write ONE primary message (2-3 sentences) that:
1. Addresses the customer by name, warmly.
2. Acknowledges they haven't visited recently (no guilt trip).
3. Offers the win-back treat with a clear next step (reply / visit / call).
Then write 2 alternative shorter variations.
Tone: warm, personal, like a friend reaching out. Avoid heavy marketing language. Include 1 emoji max.`

    case "stock_alert":
      return `Generate a low-stock alert WhatsApp message from "${ctx.businessName}" (${ctx.businessType} in ${ctx.city || "India"}) to the OWNER or stock-keeper.
${langInstruction}

Context:
- Low-stock items: ${payload.lowStockItems || "(list unavailable)"}
- Reorder-level items: ${payload.reorderItems || "(none)"}
- Out-of-stock items: ${payload.outOfStockItems || "(none)"}
- Supplier lead time (days): ${payload.leadTimeDays ?? "N/A"}
- Suggested action: ${payload.suggestedAction || "place reorder today"}

Write ONE primary message (2-4 sentences) that:
1. Opens with the alert urgency (e.g. "Stock alert: 3 items need reorder today").
2. Lists the top 3-5 items with current stock + reorder level.
3. Mentions supplier lead time if provided.
4. Calls to action (reorder via supplier / approve the reorder proposal in the Approvals tab).
Then write 2 alternative shorter variations.
Tone: urgent but calm, no panic. Use ₹ for rupees.`

    case "service_reminder":
      return `Generate a service-due WhatsApp reminder message from "${ctx.businessName}" (${ctx.businessType} in ${ctx.city || "India"}) to a customer whose service is due.
${langInstruction}

Context:
- Customer name: ${payload.customerName || "there"}
- Service type: ${payload.serviceType || "your service"}
- Service due date: ${payload.serviceDueDate || "soon"}
- Vehicle/product/asset: ${payload.assetRef || ""}
- Last service date: ${payload.lastServiceDate || "N/A"}
- Booking link or phone: ${payload.bookingContact || "reply to this message"}
- Offer (optional): ${payload.offer || ""}

Write ONE primary message (2-3 sentences) that:
1. Addresses the customer by name.
2. States that the service is due (with date) and references the specific asset (vehicle reg / product serial).
3. Offers a clear next step (book a slot / reply to confirm / call).
Then write 2 alternative shorter variations.
Tone: helpful, trustworthy. No urgency pressure. Include 1 emoji max.`

    case "appointment_confirmation":
      return `Generate an appointment confirmation WhatsApp message from "${ctx.businessName}" (${ctx.businessType} in ${ctx.city || "India"}) to a customer who just booked.
${langInstruction}

Context:
- Customer name: ${payload.customerName || "there"}
- Appointment type: ${payload.appointmentType || "your appointment"}
- Date: ${payload.date || "N/A"}
- Time: ${payload.time || "N/A"}
- Duration: ${payload.duration || "N/A"}
- Staff/stylist/agent name: ${payload.staffName || "any available"}
- Location/address: ${payload.location || ctx.city || "our shop"}
- Cancellation policy: ${payload.cancellationPolicy || "free up to 2 hours before"}

Write ONE primary message (3-4 sentences) that:
1. Confirms the booking back to the customer (date, time, service, staff).
2. Mentions the location and any prep instructions (e.g. "come 5 min early").
3. States the cancellation/reschedule policy.
4. Closes with a polite "see you then" and a contact for changes.
Then write 2 alternative shorter variations.
Tone: warm, professional, no fluff. Include 1 emoji max.`

    case "lead_followup":
      return `Generate a follow-up WhatsApp message from "${ctx.businessName}" (${ctx.businessType} in ${ctx.city || "India"}) to a captured lead.
${langInstruction}

Context:
- Lead name: ${payload.leadName || "there"}
- Lead source: ${payload.leadSource || "WhatsApp"}
- Original inquiry: ${payload.originalInquiry || "(not specified)"}
- Time since inquiry: ${payload.timeSinceInquiry || "recently"}
- Next step: ${payload.nextStep || "share a quote or schedule a call"}
- Assigned owner (if any): ${payload.assignedOwner || "our team"}

Write ONE primary message (2-3 sentences) that:
1. References the lead's original inquiry (shows you remember them).
2. Provides the next step (quote / call-back / catalog link / site-visit).
3. Closes with a clear question that elicits a yes/no reply.
Then write 2 alternative shorter variations.
Tone: respectful, not pushy. Use "Ji" if the lead name suggests Hindi speaker. Include 1 emoji max.`

    case "review_request":
      return `Generate a Google review request WhatsApp message from "${ctx.businessName}" (${ctx.businessType} in ${ctx.city || "India"}) to a recent customer.
${langInstruction}

Context:
- Customer name: ${payload.customerName || "there"}
- Recent purchase: ${payload.recentPurchase || "your recent order"}
- Purchase date: ${payload.purchaseDate || "recently"}
- Review link: ${payload.reviewLink || "(reply to get the link)"}
- Incentive (optional): ${payload.incentive || "a small thank-you treat on your next visit"}

Write ONE primary message (2-3 sentences) that:
1. Thanks the customer for their recent purchase (reference the specific item).
2. Politely asks for a Google review (no pressure, "if you have 30 seconds").
3. Mentions the incentive (if any) and how to claim it after the review.
Then write 2 alternative shorter variations.
Tone: grateful, humble. Never demand a 5-star rating. Include 1 emoji max.`
  }
}

function buildFallbackContent(ctx: ContentGenerationContext, payload: Record<string, any>): { message: string; variations: string[] } {
  switch (ctx.contentType) {
    case "daily_special":
      return {
        message: `Aaj ka special: ${payload.itemName || "Today's special"} ₹${payload.price || ""}. Order now — reply to this message.`,
        variations: [
          `Today's special: ${payload.itemName || "Special"} ₹${payload.price || ""}. Plz reply to order.`,
          `${payload.itemName || "Special"} available today at ₹${payload.price || ""}. Reply to book!`,
        ],
      }
    case "festival_greeting":
      return {
        message: `Happy ${payload.festivalName || "festival"} from ${ctx.businessName}! ${payload.offer || "10% off"} till ${payload.validTill || "Sunday"}. Visit us today.`,
        variations: [
          `${payload.festivalName || "Festival"} greetings! ${payload.offer || "Special offer"} waiting for you.`,
          `Celebrate ${payload.festivalName || "the festival"} with ${payload.offer || "exclusive offers"} at ${ctx.businessName}.`,
        ],
      }
    case "birthday":
      return {
        message: `Happy Birthday ${payload.customerName || ""}! Your birthday treat: ${payload.offer || "free dessert"} at ${ctx.businessName}. Show this message to claim.`,
        variations: [
          `Wishing you a wonderful birthday, ${payload.customerName || ""}! ${payload.offer || "Birthday surprise"} waiting.`,
          `Happy birthday from ${ctx.businessName}! ${payload.offer || "Special treat"} just for you.`,
        ],
      }
    case "promo":
    default:
      return {
        message: `${payload.promoTitle || "Special Offer"} at ${ctx.businessName}! ${payload.offer || "Discount on selected items"} till ${payload.validTill || "Sunday"}. Reply to know more.`,
        variations: [
          `${payload.promoTitle || "Offer"}: ${payload.offer || "Limited-time discount"}. Visit us today.`,
          `Limited time: ${payload.offer || "Special discount"} at ${ctx.businessName}. Ends ${payload.validTill || "Sunday"}.`,
        ],
      }

    // ─── 9 new content type fallbacks (Task 54 / G-7) ──────────────────────
    case "weekly_summary":
      return {
        message: `Weekly summary for ${ctx.businessName}: ${payload.totalOrders ?? 0} orders, ₹${payload.totalRevenue ?? 0} revenue, ${payload.newCustomers ?? 0} new customers. Top item: ${payload.topItem || "N/A"}. ${payload.atRiskCustomers ? `${payload.atRiskCustomers} at-risk customers need follow-up.` : ""} Next week's priority: ${payload.nextPriority || "drive repeat orders from regulars"}.`,
        variations: [
          `Last 7 days at ${ctx.businessName}: ₹${payload.totalRevenue ?? 0} from ${payload.totalOrders ?? 0} orders. ${payload.atRiskCustomers ? `Watch: ${payload.atRiskCustomers} customers at churn risk.` : ""}`,
          `Week recap — ${ctx.businessName}: Revenue ₹${payload.totalRevenue ?? 0}, top seller ${payload.topItem || "N/A"}. Focus next week on ${payload.nextPriority || "regulars"}.`,
        ],
      }
    case "monthly_report":
      return {
        message: `Monthly report for ${payload.month || "this month"} at ${ctx.businessName}: ${payload.totalOrders ?? 0} orders, ₹${payload.totalRevenue ?? 0} revenue (AOV ₹${payload.avgOrderValue ?? 0}). New customers: ${payload.newCustomers ?? 0}; churned: ${payload.churnedCustomers ?? 0}. Top items: ${payload.topItems || "N/A"}. Next month focus: ${payload.nextFocus || "retain at-risk customers"}.`,
        variations: [
          `${payload.month || "This month"} at ${ctx.businessName}: ₹${payload.totalRevenue ?? 0} revenue, ₹${payload.avgOrderValue ?? 0} AOV. Net new customers: ${(payload.newCustomers ?? 0) - (payload.churnedCustomers ?? 0)}.`,
          `Month recap — ${ctx.businessName}: ${payload.totalOrders ?? 0} orders, top items ${payload.topItems || "N/A"}. Strategic priority: ${payload.nextFocus || "churn reduction"}.`,
        ],
      }
    case "daily_briefing":
      return {
        message: `Good morning! ${ctx.businessName} briefing: Yesterday ₹${payload.yesterdayRevenue ?? 0} from ${payload.yesterdayOrders ?? 0} orders. Today: ${payload.pendingApprovals ?? 0} pending approvals, ${payload.pendingReminders ?? 0} reminders to dispatch, ${payload.atRiskFollowups ?? 0} at-risk follow-ups. ${payload.lowStockAlerts ? `Stock alert: ${payload.lowStockAlerts}.` : ""} Today's priority: ${payload.topPriority || "review approvals queue"}.`,
        variations: [
          `Morning briefing: ₹${payload.yesterdayRevenue ?? 0} yesterday. Open items: ${payload.pendingApprovals ?? 0} approvals, ${payload.pendingReminders ?? 0} reminders. Focus: ${payload.topPriority || "approvals"}.`,
          `Today at ${ctx.businessName}: ${payload.pendingApprovals ?? 0} approvals + ${payload.pendingReminders ?? 0} reminders pending. Yesterday: ₹${payload.yesterdayRevenue ?? 0}/${payload.yesterdayOrders ?? 0} orders. Priority: ${payload.topPriority || "clear approvals"}.`,
        ],
      }
    case "customer_winback":
      return {
        message: `Hi ${payload.customerName || "there"}, it's been ${payload.daysSinceLastVisit || "a while"} since your last visit to ${ctx.businessName}. We miss you! Here's ${payload.offer || "10% off your next order"} — valid till ${payload.validTill || "next 7 days"}. Reply to claim.`,
        variations: [
          `Hi ${payload.customerName || ""}, we miss you at ${ctx.businessName}! ${payload.offer || "10% off"} waiting — reply to claim before ${payload.validTill || "Sunday"}.`,
          `Dear ${payload.customerName || "customer"}, it's been a while! Come back to ${ctx.businessName} and enjoy ${payload.offer || "10% off"}. Valid till ${payload.validTill || "7 days"}.`,
        ],
      }
    case "stock_alert":
      return {
        message: `Stock alert at ${ctx.businessName}: ${payload.lowStockItems || "Several items"} need reorder. ${payload.outOfStockItems ? `Out of stock: ${payload.outOfStockItems}.` : ""} ${payload.leadTimeDays ? `Supplier lead time ${payload.leadTimeDays} days.` : ""} Action: ${payload.suggestedAction || "approve reorder in the Approvals tab"}.`,
        variations: [
          `Low stock at ${ctx.businessName}: ${payload.lowStockItems || "items need reorder"}. ${payload.suggestedAction || "Approve reorders today"}.`,
          `Stock check: ${payload.lowStockItems || "items running low"}. ${payload.outOfStockItems ? `Out: ${payload.outOfStockItems}.` : ""} ${payload.suggestedAction || "Place reorders now"}.`,
        ],
      }
    case "service_reminder":
      return {
        message: `Hi ${payload.customerName || "there"}, your ${payload.serviceType || "service"} for ${payload.assetRef || "your asset"} is due on ${payload.serviceDueDate || "soon"}. Last serviced ${payload.lastServiceDate || "N/A"}. Book a slot — ${payload.bookingContact || "reply to this message"}. — ${ctx.businessName}`,
        variations: [
          `Service reminder from ${ctx.businessName}: ${payload.serviceType || "Service"} due ${payload.serviceDueDate || "soon"} for ${payload.assetRef || "your asset"}. Reply to book.`,
          `Hi ${payload.customerName || ""}, your ${payload.serviceType || "service"} is due. Last: ${payload.lastServiceDate || "N/A"}. Book at ${payload.bookingContact || "reply here"}.`,
        ],
      }
    case "appointment_confirmation":
      return {
        message: `Hi ${payload.customerName || "there"}, your ${payload.appointmentType || "appointment"} at ${ctx.businessName} is confirmed for ${payload.date || "N/A"} at ${payload.time || "N/A"}. ${payload.staffName ? `With ${payload.staffName}.` : ""} Location: ${payload.location || ctx.city || "our shop"}. Cancellation: ${payload.cancellationPolicy || "free up to 2 hours before"}. See you then!`,
        variations: [
          `Booking confirmed — ${ctx.businessName}: ${payload.appointmentType || "Appointment"} on ${payload.date || "N/A"} at ${payload.time || "N/A"}. ${payload.staffName ? `Staff: ${payload.staffName}.` : ""} Reply to reschedule.`,
          `Hi ${payload.customerName || ""}, see you on ${payload.date || "N/A"} at ${payload.time || "N/A"} for ${payload.appointmentType || "your appointment"}. Location: ${payload.location || ctx.city || "our shop"}.`,
        ],
      }
    case "lead_followup":
      return {
        message: `Hi ${payload.leadName || "there"}, thanks for your interest in ${payload.originalInquiry || "our services"} at ${ctx.businessName}. Next step: ${payload.nextStep || "share a quote or schedule a call"}. ${payload.assignedOwner ? `${payload.assignedOwner} will reach out.` : "Our team will reach out shortly."} Reply to confirm a time.`,
        variations: [
          `Hi ${payload.leadName || ""}, following up on your ${payload.originalInquiry || "inquiry"} at ${ctx.businessName}. Next: ${payload.nextStep || "quote/call"}. Reply YES to proceed.`,
          `Dear ${payload.leadName || "lead"}, thank you for reaching out to ${ctx.businessName}. ${payload.nextStep || "We'll share details shortly"}. Reply to schedule a call.`,
        ],
      }
    case "review_request":
      return {
        message: `Hi ${payload.customerName || "there"}, thanks for choosing ${payload.recentPurchase || "us"} at ${ctx.businessName}! If you have 30 seconds, a quick Google review helps us a lot. ${payload.reviewLink ? `Link: ${payload.reviewLink}` : "Reply to get the review link."} ${payload.incentive ? `Bonus: ${payload.incentive} on your next visit!` : ""}`,
        variations: [
          `Thank you for your ${payload.recentPurchase || "recent order"} from ${ctx.businessName}! A 30-sec Google review would mean the world. ${payload.reviewLink ? `Link: ${payload.reviewLink}` : "Reply for link."}`,
          `Hi ${payload.customerName || ""}, we hope you loved ${payload.recentPurchase || "your order"}! Please leave us a quick Google review. ${payload.incentive ? `Treat: ${payload.incentive} on next visit.` : ""}`,
        ],
      }
  }
}

// ════════════════════════════════════════════════════════════════════════════
// 4. Helper — get pending AI action proposals (for the approvals queue)
// ════════════════════════════════════════════════════════════════════════════
export async function getPendingProposals(tenantId: string, proposalType?: string) {
  const where: any = { tenantId, status: "pending" }
  if (proposalType) where.proposalType = proposalType
  return db.aiActionProposal.findMany({
    where,
    orderBy: [{ priority: "desc" }, { createdAt: "desc" }],
    take: 50,
  })
}

// ════════════════════════════════════════════════════════════════════════════
// 5. Helper — list insight reports
// ════════════════════════════════════════════════════════════════════════════
export async function listInsightReports(tenantId: string, reportType?: string, limit = 30) {
  const where: any = { tenantId }
  if (reportType) where.reportType = reportType
  return db.insightReport.findMany({
    where,
    orderBy: { createdAt: "desc" },
    take: limit,
  })
}
