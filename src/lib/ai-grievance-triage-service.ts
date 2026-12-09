// src/lib/ai-grievance-triage-service.ts
//
// ASSET marketplace AI grievance triage — Phase 4.
//
// When a consumer files a grievance, this service:
//   1. Fetches the grievance + linked order (if any) + consumer's past
//      grievance history.
//   2. Builds a triage prompt with the consumer's complaint + context.
//   3. Calls Z.AI (via the shared getZai() instance from @/lib/ai — uses
//      the tenant's ZAI key if configured, else the shared dev key).
//   4. Parses the JSON response: {suggestedCategory, priority, sentiment,
//      suggestedResolution, escalationRecommended}.
//   5. Looks up similar past grievances (same category + resolved) for
//      "how was this handled before" context.
//   6. Stores the result in Grievance.aiTriageResult as JSON.
//   7. Returns the triage result.
//
// The AI does NOT auto-resolve or auto-escalate — it only suggests. The
// merchant sees the triage result in the grievance detail view + can act
// on it (or ignore it).
//
// Z.AI is only ever called from the backend — never from the client.

import { db } from "@/lib/db"
import { getZai } from "@/lib/ai"

// ─── Types ─────────────────────────────────────────────────────────────────

export interface TriageResult {
  suggestedCategory: string
  priority: "low" | "medium" | "high" | "urgent"
  sentiment: "positive" | "neutral" | "negative" | "angry"
  suggestedResolution: string
  escalationRecommended: boolean
  similarGrievances: SimilarGrievance[]
  model: string
  generatedAt: string
}

export interface SimilarGrievance {
  id: string
  category: string
  status: string
  resolutionNotes: string | null
  similarity: "exact_category" | "same_consumer"
}

// ─── triageGrievance ────────────────────────────────────────────────────────
// Main entry point. Called from the grievance filing API after the
// Grievance row is created. Returns the triage result + persists it to
// aiTriageResult. Safe to call multiple times (re-runs the AI + overwrites
// the stored result) — useful when the merchant adds new info.
export async function triageGrievance(grievanceId: string): Promise<TriageResult> {
  const grievance = await db.grievance.findUnique({ where: { id: grievanceId } })
  if (!grievance) throw new Error(`Grievance ${grievanceId} not found`)

  // Fetch linked order (if any) + consumer's past grievance history.
  let order: any = null
  if (grievance.orderId) {
    order = await db.marketplaceOrder.findUnique({
      where: { id: grievance.orderId },
      select: {
        orderNumber: true,
        orderState: true,
        paymentStatus: true,
        fulfillmentStatus: true,
        grandTotalPaise: true,
        placedAt: true,
        itemsSnapshotJson: true,
      },
    })
  }
  const consumerHistory = grievance.consumerId
    ? await db.grievance.findMany({
        where: {
          consumerId: grievance.consumerId,
          id: { not: grievanceId },
        },
        select: { id: true, category: true, status: true, createdAt: true },
        orderBy: { createdAt: "desc" },
        take: 5,
      })
    : []

  // Build the AI prompt.
  const prompt = buildTriagePrompt(grievance, order, consumerHistory)

  // Call Z.AI.
  let parsed: Partial<TriageResult> = {}
  let model = "unknown"
  try {
    const zai = await getZai(grievance.tenantId)
    const completion = await zai.chat.completions.create({
      model: "glm-4-flash",
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: prompt },
      ],
      temperature: 0.2,
    })
    model = (completion as any)?.model ?? "glm-4-flash"
    const rawText = (completion as any)?.choices?.[0]?.message?.content || ""
    parsed = extractJson(rawText)
  } catch (e) {
    console.error(`[ai-grievance-triage] AI call failed for ${grievanceId}:`, e)
    // Fallback: store a minimal "AI unavailable" result so the merchant
    // still sees something useful in the dashboard.
    parsed = {
      suggestedCategory: grievance.category,
      priority: "medium",
      sentiment: "neutral",
      suggestedResolution: "(AI triage unavailable — please review manually)",
      escalationRecommended: false,
    }
  }

  // Find similar past grievances — same category + resolved.
  const similar = await getSimilarGrievances(grievanceId)

  const result: TriageResult = {
    suggestedCategory: parsed.suggestedCategory ?? grievance.category,
    priority: (parsed.priority as TriageResult["priority"]) ?? "medium",
    sentiment: (parsed.sentiment as TriageResult["sentiment"]) ?? "neutral",
    suggestedResolution: parsed.suggestedResolution ?? "",
    escalationRecommended: parsed.escalationRecommended ?? false,
    similarGrievances: similar,
    model,
    generatedAt: new Date().toISOString(),
  }

  // Persist to aiTriageResult.
  await db.grievance.update({
    where: { id: grievanceId },
    data: { aiTriageResult: JSON.stringify(result) },
  })

  return result
}

// ─── getSimilarGrievances ───────────────────────────────────────────────────
// Returns past grievances with the same category that have been resolved —
// the merchant can see "how was a similar complaint handled before". Also
// includes grievances from the same consumer (if consumerId is set) so the
// merchant can spot repeat complainers.
export async function getSimilarGrievances(
  grievanceId: string,
): Promise<SimilarGrievance[]> {
  const g = await db.grievance.findUnique({ where: { id: grievanceId } })
  if (!g) return []
  // Same category + resolved — for "how was this handled before".
  const byCategory = await db.grievance.findMany({
    where: {
      tenantId: g.tenantId,
      category: g.category,
      id: { not: grievanceId },
      status: "resolved",
    },
    select: { id: true, category: true, status: true, resolutionNotes: true },
    orderBy: { resolvedAt: "desc" },
    take: 5,
  })
  const out: SimilarGrievance[] = byCategory.map((r) => ({
    id: r.id,
    category: r.category,
    status: r.status,
    resolutionNotes: r.resolutionNotes,
    similarity: "exact_category" as const,
  }))
  // Same consumer (if set) — even if not yet resolved.
  if (g.consumerId) {
    const byConsumer = await db.grievance.findMany({
      where: {
        consumerId: g.consumerId,
        id: { not: grievanceId },
      },
      select: { id: true, category: true, status: true, resolutionNotes: true },
      orderBy: { createdAt: "desc" },
      take: 3,
    })
    for (const r of byConsumer) {
      // Only add if not already in the byCategory list.
      if (!out.find((x) => x.id === r.id)) {
        out.push({
          id: r.id,
          category: r.category,
          status: r.status,
          resolutionNotes: r.resolutionNotes,
          similarity: "same_consumer" as const,
        })
      }
    }
  }
  return out
}

// ─── suggestResolution ─────────────────────────────────────────────────────
// AI suggests a resolution text for a grievance. Used by the merchant when
// they're stuck — they click "AI suggest resolution" and the AI returns a
// draft they can edit + send. Does NOT auto-write to the grievance.
export async function suggestResolution(grievanceId: string): Promise<string> {
  const grievance = await db.grievance.findUnique({ where: { id: grievanceId } })
  if (!grievance) throw new Error(`Grievance ${grievanceId} not found`)

  // Re-use the triage result if present — it already has a suggestedResolution.
  const existing = parseExistingTriage(grievance.aiTriageResult)
  if (existing?.suggestedResolution) {
    return existing.suggestedResolution
  }

  // Otherwise run a fresh triage — its returned result has the suggestion.
  const triage = await triageGrievance(grievanceId)
  return triage.suggestedResolution
}

// ─── Prompt builder + JSON parser ──────────────────────────────────────────

const SYSTEM_PROMPT = `You are an AI grievance triage assistant for an Indian e-commerce marketplace. You analyze consumer grievances and suggest how the merchant should handle them.

You MUST respond with a single JSON object (no markdown, no prose, no code fences) with these fields:
- suggestedCategory: one of [product_quality, delivery_delay, wrong_item, refund_delay, payment_issue, staff_behavior, false_advertising, other]
- priority: one of [low, medium, high, urgent] — base on severity + consumer sentiment
- sentiment: one of [positive, neutral, negative, angry]
- suggestedResolution: a single sentence (≤200 chars) the merchant could send to the consumer as a draft reply
- escalationRecommended: boolean — true if the merchant should escalate immediately (e.g. legal threat, repeat complainer, severe safety issue)

Use Indian English. Be concise. Never invent facts not in the grievance.`

function buildTriagePrompt(
  grievance: {
    id: string
    category: string
    description: string
    consumerName: string
    consumerPhone: string
    consumerEmail: string | null
    orderId: string | null
    createdAt: Date
  },
  order: any,
  consumerHistory: { id: string; category: string; status: string; createdAt: Date }[],
): string {
  const lines: string[] = []
  lines.push(`Grievance ID: ${grievance.id}`)
  lines.push(`Filed at: ${grievance.createdAt.toISOString()}`)
  lines.push(`Consumer: ${grievance.consumerName} — ${grievance.consumerPhone}${grievance.consumerEmail ? ` — ${grievance.consumerEmail}` : ""}`)
  lines.push(`Reported category: ${grievance.category}`)
  lines.push(`Description: ${grievance.description}`)
  if (order) {
    lines.push(`Linked order: ${order.orderNumber} (state=${order.orderState}, payment=${order.paymentStatus}, fulfillment=${order.fulfillmentStatus}, total=${order.grandTotalPaise / 100} INR, placed at ${order.placedAt?.toISOString?.() ?? "unknown"})`)
    if (order.itemsSnapshotJson) {
      try {
        const items = JSON.parse(order.itemsSnapshotJson) as any[]
        lines.push(`Order items: ${items.map((i) => `${i.title ?? "Item"} x${i.quantity ?? 1}`).join(", ")}`)
      } catch {
        // ignore parse errors
      }
    }
  } else {
    lines.push("Linked order: none (general complaint, not order-specific)")
  }
  if (consumerHistory.length > 0) {
    lines.push(`Consumer past grievances (${consumerHistory.length} recent):`)
    for (const h of consumerHistory) {
      lines.push(`  - ${h.category} (${h.status}) at ${h.createdAt.toISOString()}`)
    }
  } else {
    lines.push("Consumer past grievances: none (first-time complainer)")
  }
  lines.push("")
  lines.push("Respond with the JSON triage result only.")
  return lines.join("\n")
}

function extractJson(raw: string): Partial<TriageResult> {
  if (!raw) return {}
  // Strip markdown code fences if present.
  let text = raw.trim()
  if (text.startsWith("```")) {
    text = text.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "")
  }
  // Find the first { and last } — handles leading/trailing junk.
  const start = text.indexOf("{")
  const end = text.lastIndexOf("}")
  if (start === -1 || end === -1 || end <= start) return {}
  try {
    return JSON.parse(text.slice(start, end + 1))
  } catch {
    return {}
  }
}

function parseExistingTriage(raw: string | null): Partial<TriageResult> | null {
  if (!raw) return null
  try {
    return JSON.parse(raw) as Partial<TriageResult>
  } catch {
    return null
  }
}
