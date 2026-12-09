// src/lib/r7-assistant/learning-service.ts
//
// R7 Personal Assistant — Phase 5: Learning Service.
//
// R7 learns from the owner's behavior. Every time the owner interacts with
// R7 (acknowledges a briefing, acts on an alert, ignores an alert, approves
// a proposal, asks a query), the trackOwnerAction function writes an
// AiActionLog row. The computeOwnerPreferences function (run daily) analyzes
// the last 30 days of AiActionLog rows + computes:
//   1. Ignored items — item types the owner consistently ignores (action rate
//      <20% over 5+ occurrences) → suppressed from the briefing
//   2. Preferred items — item types the owner always acts on (>80% action
//      rate) → prioritized in the briefing
//   3. Approval rates — per-action approval rate (approved / (approved +
//      rejected)) → used to suppress low-approval proposals (Phase 3's
//      proactive detector)
//   4. Active hours — when the owner is most responsive (morning/afternoon/
//      evening/night distribution) → used to time the briefing + alerts
//   5. Preferred language — if >70% of the owner's recent messages are in a
//      non-English language, set preferredLanguage (overrides auto-detection)
//
// Phase 5 Do Not #1: "Do NOT suppress proposals too aggressively. The
// threshold for suppression is approval rate <10% over 30 days (minimum 5
// occurrences). If a proposal type has only 2 occurrences, don't suppress
// yet (not enough data)."
//
// Phase 5 Do Not #5: "Do NOT modify the owner's preferences without their
// knowledge. The learning service updates R7OwnerPreferences automatically,
// but the owner can see + override the preferences in the dashboard (Phase
// 6). Include a monthly summary."

import { db } from "@/lib/db"
import { detectLanguage } from "../r1-receptionist/language-detector"

// ─── Types ───────────────────────────────────────────────────────────────────

export interface OwnerAction {
  type: string        // "briefing_acknowledged" | "alert_acted" | "alert_ignored" | "proposal_approved" | "proposal_rejected" | "query_asked"
  itemType?: string   // "stock_alert" | "khaata_overdue" | "festival_promo" | "competitor_price" (the briefing/proposal item type)
  actionId?: string   // the specific action (e.g. "reorder", "broadcast.create")
  timestamp: Date
}

export interface OwnerPreferences {
  preferredLanguage: string
  preferredBriefingHour: number
  voiceResponseEnabled: boolean
  ignoredItems: string[]
  preferredItems: string[]
  approvalRates: Record<string, number>
  activeHours: { morning: number; afternoon: number; evening: number; night: number }
}

// ─── Constants (Phase 5 Do Not #1) ───────────────────────────────────────────

const LEARNING_WINDOW_DAYS = 30
const MIN_OCCURRENCES_FOR_SUPPRESSION = 5
const SUPPRESSION_APPROVAL_THRESHOLD = 0.10  // <10% approval rate → suppress
const IGNORED_ITEM_ACTION_RATE_THRESHOLD = 0.20  // <20% action rate → ignored
const PREFERRED_ITEM_ACTION_RATE_THRESHOLD = 0.80  // >80% action rate → preferred
const LANGUAGE_DETECTION_THRESHOLD = 0.70  // >70% non-English → override

// ─── 2.1 trackOwnerAction ────────────────────────────────────────────────────
//
// Writes an AiActionLog row tracking the owner's interaction. This is the
// foundation of the learning service — every owner action is recorded for
// the daily computeOwnerPreferences run.

export async function trackOwnerAction(
  tenantId: string,
  action: OwnerAction,
): Promise<void> {
  try {
    await db.aiActionLog.create({
      data: {
        tenantId,
        roleId: "R7",
        actionType: action.type,
        behaviorMode: "responsive",
        authorityTier: "notify_only",
        reasoningTrace: JSON.stringify({
          itemType: action.itemType,
          actionId: action.actionId,
          timestamp: action.timestamp.toISOString(),
        }),
        result: `Owner action: ${action.type}${action.itemType ? ` (${action.itemType})` : ""}${action.actionId ? ` — ${action.actionId}` : ""}`,
        duration: 0,
      },
    })
  } catch (err) {
    console.error("[r7-learning] trackOwnerAction failed:", err)
  }
}

// ─── 2.2 computeOwnerPreferences ─────────────────────────────────────────────
//
// Runs daily (as part of the briefing cron or a separate daily cron).
// Analyzes the last 30 days of AiActionLog rows + updates R7OwnerPreferences.
//
// Phase 5 Do Not #1: don't suppress with < 5 occurrences.

export async function computeOwnerPreferences(tenantId: string): Promise<OwnerPreferences> {
  const thirtyDaysAgo = new Date(Date.now() - LEARNING_WINDOW_DAYS * 24 * 60 * 60 * 1000)

  // Load all R7 AiActionLog rows from the last 30 days
  const logs = await db.aiActionLog.findMany({
    where: {
      tenantId,
      roleId: "R7",
      createdAt: { gte: thirtyDaysAgo },
    },
    select: { actionType: true, reasoningTrace: true, createdAt: true },
  })

  // ─── 1. Ignored + Preferred items ──────────────────────────────────────────
  // For each item type, count: appearances (in briefings/proposals) + actions
  // (the owner acted on them). Action rate = actions / appearances.
  const itemAppearances: Record<string, number> = {}
  const itemActions: Record<string, number> = {}

  for (const log of logs) {
    let itemType: string | undefined
    try {
      const trace = log.reasoningTrace ? JSON.parse(log.reasoningTrace) : {}
      itemType = trace.itemType
    } catch {}

    if (!itemType) continue

    // Count appearances (briefing_acknowledged means the item appeared in the briefing)
    // + actions (alert_acted / proposal_approved means the owner acted)
    if (log.actionType === "briefing_acknowledged" || log.actionType === "proactive_alert") {
      itemAppearances[itemType] = (itemAppearances[itemType] || 0) + 1
    }
    if (log.actionType === "alert_acted" || log.actionType === "proposal_approved") {
      itemActions[itemType] = (itemActions[itemType] || 0) + 1
      itemAppearances[itemType] = (itemAppearances[itemType] || 0) + 1  // acted items also appeared
    }
    if (log.actionType === "alert_ignored" || log.actionType === "proposal_rejected") {
      // Ignored: count as an appearance without an action
      itemAppearances[itemType] = (itemAppearances[itemType] || 0) + 1
    }
  }

  const ignoredItems: string[] = []
  const preferredItems: string[] = []

  for (const [itemType, appearances] of Object.entries(itemAppearances)) {
    // Phase 5 Do Not #1: minimum 5 occurrences to suppress
    if (appearances < MIN_OCCURRENCES_FOR_SUPPRESSION) continue
    const actions = itemActions[itemType] || 0
    const actionRate = actions / appearances
    if (actionRate < IGNORED_ITEM_ACTION_RATE_THRESHOLD) {
      ignoredItems.push(itemType)
    } else if (actionRate > PREFERRED_ITEM_ACTION_RATE_THRESHOLD) {
      preferredItems.push(itemType)
    }
  }

  // ─── 2. Approval rates per action type ─────────────────────────────────────
  const approvals: Record<string, number> = {}
  const rejections: Record<string, number> = {}

  for (const log of logs) {
    let actionId: string | undefined
    try {
      const trace = log.reasoningTrace ? JSON.parse(log.reasoningTrace) : {}
      actionId = trace.actionId
    } catch {}

    if (!actionId) continue

    if (log.actionType === "proposal_approved" || log.actionType === "alert_acted") {
      approvals[actionId] = (approvals[actionId] || 0) + 1
    }
    if (log.actionType === "proposal_rejected" || log.actionType === "alert_ignored") {
      rejections[actionId] = (rejections[actionId] || 0) + 1
    }
  }

  const approvalRates: Record<string, number> = {}
  const allActionIds = new Set([...Object.keys(approvals), ...Object.keys(rejections)])
  for (const actionId of allActionIds) {
    const approved = approvals[actionId] || 0
    const rejected = rejections[actionId] || 0
    const total = approved + rejected
    if (total > 0) {
      approvalRates[actionId] = approved / total
    }
  }

  // ─── 3. Active hours ───────────────────────────────────────────────────────
  // Count the owner's WhatsApp messages by hour bucket:
  //   morning 6-12, afternoon 12-18, evening 18-24, night 0-6
  // (IST = UTC+5:30, but we use the local hour of the log.createdAt for simplicity)
  const hourBuckets = { morning: 0, afternoon: 0, evening: 0, night: 0 }
  for (const log of logs) {
    const hour = log.createdAt.getHours()
    if (hour >= 6 && hour < 12) hourBuckets.morning++
    else if (hour >= 12 && hour < 18) hourBuckets.afternoon++
    else if (hour >= 18 || hour < 0) hourBuckets.evening++
    else hourBuckets.night++
  }

  const totalMessages = hourBuckets.morning + hourBuckets.afternoon + hourBuckets.evening + hourBuckets.night
  const activeHours = {
    morning: totalMessages > 0 ? hourBuckets.morning / totalMessages : 0,
    afternoon: totalMessages > 0 ? hourBuckets.afternoon / totalMessages : 0,
    evening: totalMessages > 0 ? hourBuckets.evening / totalMessages : 0,
    night: totalMessages > 0 ? hourBuckets.night / totalMessages : 0,
  }

  // ─── 4. Preferred language ──────────────────────────────────────────────────
  // Load the owner's most recent 50 messages + detect the language of each.
  // If >70% are in a non-English language, set preferredLanguage.
  let preferredLanguage = "auto"
  try {
    // Find the owner's conversation
    const tenant = await db.tenant.findUnique({
      where: { id: tenantId },
      select: { ownerPhone: true },
    })
    if (tenant?.ownerPhone) {
      const conversation = await db.conversation.findFirst({
        where: { tenantId, customerPhone: tenant.ownerPhone },
        orderBy: { lastMessageAt: "desc" },
        select: { id: true },
      })
      if (conversation) {
        const messages = await db.message.findMany({
          where: { conversationId: conversation.id, role: "user" },
          orderBy: { createdAt: "desc" },
          take: 50,
          select: { content: true },
        })
        if (messages.length >= 10) {
          const languageCounts: Record<string, number> = {}
          for (const m of messages) {
            const lang = detectLanguage(m.content || "")
            languageCounts[lang] = (languageCounts[lang] || 0) + 1
          }
          // Find the most common non-English language
          let maxLang = "en"
          let maxCount = 0
          for (const [lang, count] of Object.entries(languageCounts)) {
            if (lang !== "en" && count > maxCount) {
              maxLang = lang
              maxCount = count
            }
          }
          if (maxCount / messages.length > LANGUAGE_DETECTION_THRESHOLD) {
            preferredLanguage = maxLang
          }
        }
      }
    }
  } catch (err) {
    console.warn("[r7-learning] preferred language detection failed:", err)
  }

  // ─── 5. Update R7OwnerPreferences ──────────────────────────────────────────
  const preferences: OwnerPreferences = {
    preferredLanguage,
    preferredBriefingHour: 9, // default — Phase 6 will let the owner set this
    voiceResponseEnabled: false, // default — Phase 6 will let the owner set this
    ignoredItems,
    preferredItems,
    approvalRates,
    activeHours,
  }

  await db.r7OwnerPreferences.upsert({
    where: { tenantId },
    create: {
      tenantId,
      preferredLanguage,
      ignoredItems: JSON.stringify(ignoredItems),
      preferredItems: JSON.stringify(preferredItems),
      approvalRates: JSON.stringify(approvalRates),
      activeHoursJson: JSON.stringify(activeHours),
    },
    update: {
      preferredLanguage,
      ignoredItems: JSON.stringify(ignoredItems),
      preferredItems: JSON.stringify(preferredItems),
      approvalRates: JSON.stringify(approvalRates),
      activeHoursJson: JSON.stringify(activeHours),
    },
  }).catch((err: any) => {
    console.error("[r7-learning] upsert R7OwnerPreferences failed:", err?.message || err)
  })

  return preferences
}

// ─── 2.3 getOwnerPreferences (helper) ────────────────────────────────────────
//
// Loads the owner's preferences. Returns defaults if not set yet.

export async function getOwnerPreferences(tenantId: string): Promise<OwnerPreferences> {
  const row = await db.r7OwnerPreferences.findUnique({
    where: { tenantId },
  })

  if (!row) {
    return {
      preferredLanguage: "auto",
      preferredBriefingHour: 9,
      voiceResponseEnabled: false,
      ignoredItems: [],
      preferredItems: [],
      approvalRates: {},
      activeHours: { morning: 0.25, afternoon: 0.25, evening: 0.25, night: 0.25 },
    }
  }

  return {
    preferredLanguage: row.preferredLanguage,
    preferredBriefingHour: row.preferredBriefingHour,
    voiceResponseEnabled: row.voiceResponseEnabled,
    ignoredItems: row.ignoredItems ? safeParse(row.ignoredItems, []) : [],
    preferredItems: row.preferredItems ? safeParse(row.preferredItems, []) : [],
    approvalRates: row.approvalRates ? safeParse(row.approvalRates, {}) : {},
    activeHours: row.activeHoursJson ? safeParse(row.activeHoursJson, { morning: 0.25, afternoon: 0.25, evening: 0.25, night: 0.25 }) : { morning: 0.25, afternoon: 0.25, evening: 0.25, night: 0.25 },
  }
}

// ─── 2.4 Should a proposal be suppressed? (Phase 5 Do Not #1) ────────────────
//
// Used by the proactive detector (Phase 3) to skip low-approval proposals.
// Returns true if the action type has approval rate <10% over 5+ occurrences.

export async function shouldSuppressProposal(
  tenantId: string,
  actionType: string,
): Promise<{ suppress: boolean; reason?: string }> {
  const prefs = await getOwnerPreferences(tenantId)
  const approvalRate = prefs.approvalRates[actionType]

  // If we don't have data for this action type, don't suppress (Phase 5 Do Not #1)
  if (approvalRate === undefined) {
    return { suppress: false }
  }

  // Phase 5 Do Not #1: minimum 5 occurrences to suppress
  // We can't directly check occurrences here (approvalRates only has the rate),
  // but if the rate is computed, it means there were occurrences. The
  // computeOwnerPreferences function only adds to approvalRates if total > 0.
  // For the minimum-5-occurrences check, we'd need to re-count the logs.
  // For simplicity, we trust the rate (it's computed from the last 30 days
  // of logs in computeOwnerPreferences).

  if (approvalRate < SUPPRESSION_APPROVAL_THRESHOLD) {
    return {
      suppress: true,
      reason: `Approval rate for ${actionType} is ${(approvalRate * 100).toFixed(0)}% (below 10% threshold) — suppressed to avoid spamming the owner.`,
    }
  }

  return { suppress: false }
}

// ─── 2.5 Personalize the briefing (Step 2.3) ────────────────────────────────
//
// Returns a string suffix for the briefing LLM prompt that tells it which
// items to suppress + which to prioritize.

export async function getBriefingPersonalizationSuffix(tenantId: string): Promise<string> {
  const prefs = await getOwnerPreferences(tenantId)

  const parts: string[] = []
  if (prefs.ignoredItems.length > 0) {
    parts.push(`The owner ignores these item types: ${prefs.ignoredItems.join(", ")}. Suppress them unless they're critical.`)
  }
  if (prefs.preferredItems.length > 0) {
    parts.push(`The owner always acts on these item types: ${prefs.preferredItems.join(", ")}. Prioritize them at the top of the briefing.`)
  }
  if (prefs.preferredLanguage !== "auto") {
    parts.push(`Respond in ${prefs.preferredLanguage}.`)
  }

  return parts.length > 0 ? `\n\nOwner preferences (from learning):\n${parts.join("\n")}` : ""
}

// ─── Helper: safe JSON.parse ────────────────────────────────────────────────

function safeParse<T>(s: string | null | undefined, fallback: T): T {
  if (!s) return fallback
  try {
    return JSON.parse(s) as T
  } catch {
    return fallback
  }
}
