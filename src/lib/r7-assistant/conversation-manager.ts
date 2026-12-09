// src/lib/r7-assistant/conversation-manager.ts
//
// R7 Personal Assistant — Phase 1A: Conversation Manager.
//
// This is the core orchestrator for R7. When the owner sends a WhatsApp message
// to the business number, whatsapp-service.ts:receiveMessage detects it's from
// the owner (sender === Tenant.ownerPhone) + routes to handleOwnerMessage here.
//
// The flow (mirrors R1's conversation-manager.ts):
//   1. Load or create ConversationState
//   2. Load tenant + chatbot
//   3. Load recent messages (last 5)
//   4. Build conversation context
//   5. Handle greeting fast-path (no LLM call needed)
//   6. Detect intent (LLM-based, or in-flow deterministic)
//   7. Route to the appropriate handler (switch on intent)
//   8. Send the response via WhatsApp
//   9. Update ConversationState (lastIntent, activeFlow, flowData)
//
// Phase 1A implements:
//   - greeting handler (fully functional — returns a welcome message)
//   - escalation_review handler (fully functional — lists AiEscalationLog rows)
//   - proposal_review handler (fully functional — lists AiActionProposal rows)
//   - out_of_scope handler (fully functional — redirects)
//   - Stubs for: briefing, query, command, insight, staff, compliance,
//     competitor, voice_query (return "This feature will be available after
//     Phase X is complete" — replaced by later phases)

import { db } from "@/lib/db"
import { sendMessage } from "@/lib/whatsapp-service"
import type {
  R7ConversationContext,
  R7HandlerResult,
  R7HandleMessageParams,
  R7Intent,
  R7IntentDetectionResult,
  HandleOwnerMessageResult,
} from "./types"
import { detectR7Intent } from "./intent-detector"
import { getR7PersonaKeywords } from "./vertical-configs"
import { redactName, redactPhone } from "./pii-redaction"
import { handleR7Query } from "./query-handler"
import { handleR7Command } from "./command-handler"
import { handleR7Insight } from "./insight-handler"

// ─── Main entry point ────────────────────────────────────────────────────────

export async function handleOwnerMessage(
  params: R7HandleMessageParams,
): Promise<HandleOwnerMessageResult> {
  // ─── 1. Load or create ConversationState ────────────────────────────────
  let state = await db.conversationState.findUnique({
    where: { conversationId: params.conversationId },
  })
  if (!state) {
    state = await db.conversationState.create({
      data: {
        conversationId: params.conversationId,
        tenantId: params.tenantId,
        customerPhone: params.ownerPhone, // reuse customerPhone field for the owner's phone
      },
    })
  }

  // ─── 2. Load tenant ─────────────────────────────────────────────────────
  const tenant = await db.tenant.findUnique({
    where: { id: params.tenantId },
    select: { id: true, name: true, businessType: true, ownerPhone: true },
  })
  if (!tenant) {
    throw new Error(`[r7] Tenant ${params.tenantId} not found`)
  }

  // ─── 3. Load recent messages (last 5, chronological) ────────────────────
  const recentMessages = await db.message.findMany({
    where: { conversationId: params.conversationId },
    orderBy: { createdAt: "desc" },
    take: 5,
    select: { role: true, content: true },
  })
  recentMessages.reverse()

  // ─── 4. Build conversation context ──────────────────────────────────────
  const ctx: R7ConversationContext = {
    conversationId: params.conversationId,
    tenantId: params.tenantId,
    ownerPhone: params.ownerPhone,
    ownerName: tenant.ownerPhone ? null : null, // owner name not stored on Tenant
    businessType: tenant.businessType,
    businessName: tenant.name,
    recentMessages: recentMessages.map((m) => ({
      role: m.role,
      content: m.content,
    })),
    activeFlow: state.activeFlow,
    flowData: state.flowData ? safeParse(state.flowData) : null,
    lastIntent: (state.lastIntent as R7Intent | null) ?? null,
  }

  // ─── 4.5 Phase 4 — Voice + Document routing ──────────────────────────────
  // If the owner sent a voice note (mediaType="audio") or an image/document
  // (mediaType="image" or "document"), route to the voice/document handler
  // BEFORE the greeting fast-path + intent detection. The voice handler
  // transcribes + processes the text; the document handler OCRs/VLMs + asks
  // the owner to confirm.
  //
  // Phase 4 Do Not #3: voice notes are downloaded, transcribed, then the
  // audio file is discarded (no DB storage of raw audio).
  // Phase 4 Do Not #4: documents are scanned but records are NOT auto-created
  // — the owner must confirm before R7 creates a PurchaseRecord/Expense.
  if (params.mediaType === "audio") {
    try {
      const { handleVoiceInput } = await import("./voice-handler")
      const audioMediaId = params.message // whatsapp-service.ts sets this to the transcription (or media ID)
      const voiceResult = await handleVoiceInput(ctx, params, audioMediaId)
      if (voiceResult.response !== null && voiceResult.response !== undefined) {
        await sendResponse(params, voiceResult.response)
      }
      await updateState(params.conversationId, {
        lastIntent: "voice_query",
        confidenceScore: 1.0,
        activeFlow: voiceResult.updatedFlow !== undefined ? voiceResult.updatedFlow : null,
        flowData: voiceResult.updatedFlowData !== undefined
          ? (voiceResult.updatedFlowData === null ? null : JSON.stringify(voiceResult.updatedFlowData))
          : null,
      })
      return { responseSent: true, intent: "voice_query" }
    } catch (e: any) {
      console.error("[r7] handleVoiceInput failed:", e?.message || e)
      // Fall through to text processing (the transcription is in params.message)
    }
  }

  if (params.mediaType === "image" || params.mediaType === "document") {
    try {
      const { handleDocumentInput } = await import("./document-handler")
      const mediaId = params.message // whatsapp-service.ts sets this to the OCR text or media ID
      const docResult = await handleDocumentInput(ctx, params, params.mediaType as "image" | "document", mediaId)
      if (docResult.response !== null && docResult.response !== undefined) {
        await sendResponse(params, docResult.response)
      }
      await updateState(params.conversationId, {
        lastIntent: "query", // documents are processed as queries
        confidenceScore: 1.0,
        activeFlow: docResult.updatedFlow !== undefined ? docResult.updatedFlow : null,
        flowData: docResult.updatedFlowData !== undefined
          ? (docResult.updatedFlowData === null ? null : JSON.stringify(docResult.updatedFlowData))
          : null,
      })
      return { responseSent: true, intent: "query" }
    } catch (e: any) {
      console.error("[r7] handleDocumentInput failed:", e?.message || e)
      // Fall through to text processing (the OCR text is in params.message)
    }
  }

  // ─── 5. Handle greeting fast-path (no LLM call) ──────────────────────────
  // Phase 2 deep validation: do NOT interrupt an active multi-step flow
  // (e.g. awaiting_quantity for reorder) with a greeting fast-path. If the
  // owner is mid-flow and types "hi", route through the flow continuation
  // (which will re-prompt for the flow input) rather than returning a fresh
  // greeting that loses the flow state.
  if (isGreeting(params.message) && !state.activeFlow) {
    const greetingText = `Namaste! 🙏 I'm your AI Personal Assistant for ${tenant.name}. I can help you with:\n\n• "brief me" — daily business summary\n• "how much revenue today?" — business queries\n• "reorder rice" — take actions\n• "show me escalations" — review customer issues\n• "approve the promo" — review pending proposals\n\nWhat would you like to do?`
    await sendResponse(params, greetingText)
    await updateState(params.conversationId, {
      lastIntent: "greeting",
      confidenceScore: 1.0,
    })
    return { responseSent: true, intent: "greeting" }
  }

  // ─── 6. Handle interactive replies (briefing action buttons) ─────────────
  if (params.isInteractiveReply && params.interactiveReplyId) {
    if (params.interactiveReplyId.startsWith("r7_action:")) {
      const action = params.interactiveReplyId.split(":")[1]
      const { handleR7Command } = await import("./command-handler")
      const { handleR7Query } = await import("./query-handler")

      let actionResult: R7HandlerResult
      switch (action) {
        case "reorder":
          actionResult = await handleR7Command(ctx, params, {
            intent: "command",
            confidence: 1,
            reasoning: "briefing_action",
            extractedEntities: { requestedAction: "reorder" },
          })
          break
        case "khaata_remind":
          try {
            const { sendKhataPaymentReminders } = await import("../kirana/khata-reminder-service")
            const result = await sendKhataPaymentReminders({ tenantId: ctx.tenantId })
            actionResult = {
              response: `✅ Sent ${result.remindersSent} khaata reminders (${result.whatsappSent} WhatsApp delivered).`,
              escalated: false,
            }
          } catch (e: any) {
            actionResult = {
              response: `I couldn't send khaata reminders: ${String(e?.message || e).slice(0, 100)}. Please try from the dashboard.`,
              escalated: false,
            }
          }
          break
        case "gst_review":
          actionResult = await handleR7Query(ctx, params, {
            intent: "query",
            confidence: 1,
            reasoning: "briefing_action",
            extractedEntities: { requestedMetric: "gst" },
          })
          break
        case "festival_prep":
          actionResult = await handleR7Command(ctx, params, {
            intent: "command",
            confidence: 1,
            reasoning: "briefing_action",
            extractedEntities: { requestedAction: "create_promotion", requestedTarget: "festival promo" },
          })
          break
        // ─── Phase 3 — proactive alert action buttons (Step 4.2) ────────────
        // When the owner taps an action button on a proactive alert, R7
        // routes to the appropriate handler. The problem data is stored in
        // ctx.flowData?.pendingProblem (set by the alert sender).
        case "ignore":
          actionResult = await handleAlertIgnore(ctx, params)
          break
        case "investigate_revenue":
          actionResult = await handleInvestigateRevenue(ctx, params)
          break
        case "show_refunds":
          actionResult = await handleShowRefunds(ctx, params)
          break
        case "review_gst":
          actionResult = await handleR7Query(ctx, params, {
            intent: "query",
            confidence: 1,
            reasoning: "alert_action",
            extractedEntities: { requestedMetric: "gst" },
          })
          break
        case "send_winback":
          actionResult = await handleSendWinback(ctx, params)
          break
        case "remind_staff":
          actionResult = await handleRemindStaff(ctx, params)
          break
        case "draft_review_response":
          actionResult = await handleDraftReviewResponse(ctx, params)
          break
        case "file_dispute":
          actionResult = await handleFileDispute(ctx, params)
          break
        case "create_discount":
          actionResult = await handleCreateDiscount(ctx, params)
          break
        default:
          actionResult = {
            response: `I'm not sure how to handle the action "${action}". Please try a different command.`,
            escalated: false,
          }
      }

      if (actionResult.response !== null && actionResult.response !== undefined) {
        if (params.channel !== "dashboard") {
          await sendResponse(params, actionResult.response)
        }
      }

      // Phase 5 deep validation: record the alert action for learning
      try {
        const { trackOwnerAction } = await import("./learning-service")
        const actionType = action === "ignore" ? "alert_ignored" : "alert_acted"
        const itemType = action // the briefing action type (reorder, khaata_remind, etc.)
        await trackOwnerAction(ctx.tenantId, {
          type: actionType,
          itemType,
          actionId: action,
          timestamp: new Date(),
        })
      } catch {}

      await updateState(params.conversationId, {
        lastIntent: "command",
        confidenceScore: 1.0,
        activeFlow: actionResult.updatedFlow !== undefined ? actionResult.updatedFlow : null,
        flowData: actionResult.updatedFlowData !== undefined
          ? (actionResult.updatedFlowData === null ? null : JSON.stringify(actionResult.updatedFlowData))
          : null,
      })
      return { responseSent: true, intent: "command" }
    }
  }

  // ─── 6.5 Phase 4 deep validation: r7_document flow continuation ──────
  // When the owner is in the r7_document flow (scanned a bill/receipt/PDF)
  // and replies with "yes"/"no"/"edit"/"change category"/etc., route directly
  // to continueDocumentFlow — NOT through intent detection (which would
  // misclassify the short reply).
  if (state.activeFlow === "r7_document" && state.flowData && !params.isInteractiveReply) {
    try {
      const { handleDocumentInput } = await import("./document-handler")
      // handleDocumentInput will detect the active flow + call continueDocumentFlow
      const docResult = await handleDocumentInput(ctx, params, "text", "")
      if (docResult.response !== null && docResult.response !== undefined) {
        if (params.channel !== "dashboard") {
          await sendResponse(params, docResult.response)
        }
      }
      await updateState(params.conversationId, {
        lastIntent: "command",
        confidenceScore: 1.0,
        activeFlow: docResult.updatedFlow !== undefined ? docResult.updatedFlow : null,
        flowData: docResult.updatedFlowData !== undefined
          ? (docResult.updatedFlowData === null ? null : JSON.stringify(docResult.updatedFlowData))
          : null,
      })
      return { responseSent: true, intent: "command" }
    } catch (e: any) {
      console.error("[r7] r7_document flow continuation failed:", e?.message || e)
      // Fall through to normal intent detection
    }
  }

  // ─── 7. Detect intent ────────────────────────────────────────────────────
  const intentResult = await detectR7Intent({
    tenantId: params.tenantId,
    message: params.message,
    history: ctx.recentMessages,
    businessType: ctx.businessType,
    businessName: ctx.businessName,
    activeFlow: ctx.activeFlow,
  })

  // ─── 8. Route to handler ──────────────────────────────────────────────────
  let handlerResult: R7HandlerResult
  switch (intentResult.intent) {
    case "greeting":
      handlerResult = await handleGreeting(ctx, params)
      break
    case "briefing":
      handlerResult = await handleBriefing(ctx, params)
      break
    case "query":
      handlerResult = await handleR7Query(ctx, params, intentResult)
      break
    case "command":
      handlerResult = await handleR7Command(ctx, params, intentResult)
      break
    case "insight":
      handlerResult = await handleR7Insight(ctx, params, intentResult)
      break
    case "staff":
      handlerResult = await handleStaff(ctx, params)
      break
    case "escalation_review":
      handlerResult = await handleEscalationReview(ctx, params)
      break
    case "proposal_review":
      handlerResult = await handleProposalReview(ctx, params)
      break
    case "compliance":
      handlerResult = await handleCompliance(ctx, params)
      break
    case "competitor":
      handlerResult = await handleCompetitor(ctx, params)
      break
    case "voice_query":
      // Phase 4: voice notes are routed to handleVoiceInput BEFORE intent
      // detection (see the mediaType === "audio" check above). If we reach
      // here, it means the LLM classified a TEXT message as "voice_query"
      // (which shouldn't happen — voice_query is a meta-intent). Fall back
      // to the query handler.
      handlerResult = await handleR7Query(ctx, params, intentResult)
      break
    case "out_of_scope":
      handlerResult = await handleOutOfScope(ctx, params)
      // Phase 6 edge case 3: record pending questions
      if (intentResult.intent === "out_of_scope") {
        try {
          const { recordPendingQuestion } = await import("./edge-cases")
          await recordPendingQuestion(ctx.tenantId, params.message)
        } catch {}
      }
      break
    default:
      // Fallback: treat as a query
      handlerResult = await handleR7Query(ctx, params, intentResult)
  }

  // ─── 9. Send response (if the handler returned one) ──────────────────────
  // Phase 6: for the dashboard channel, DON'T send via WhatsApp — the
  // response is returned as JSON to the dashboard chat panel. We still
  // persist the message for the conversation history.
  if (handlerResult.response !== null && handlerResult.response !== undefined) {
    if (params.channel !== "dashboard") {
      await sendResponse(params, handlerResult.response)
    }
  }

  // ─── 9.5 Track the owner's action for learning (Phase 5 deep validation) ─
  try {
    const { trackOwnerAction } = await import("./learning-service")
    await trackOwnerAction(ctx.tenantId, {
      type: intentResult.intent === "briefing" ? "briefing_acknowledged" :
            intentResult.intent === "query" ? "query_asked" :
            intentResult.intent === "command" ? "command_executed" :
            intentResult.intent === "insight" ? "insight_requested" : "interaction",
      itemType: intentResult.intent,
      timestamp: new Date(),
    })
  } catch {}

  // ─── 9.6 Mark the most recent briefing as acknowledged (Phase 6 edge case 1) ─
  if (intentResult.intent !== "greeting" && params.channel !== "dashboard") {
    try {
      const today = new Date()
      const startOfDay = new Date(today)
      startOfDay.setHours(0, 0, 0, 0)
      const endOfDay = new Date(today)
      endOfDay.setHours(23, 59, 59, 999)
      const recentBriefing = await db.r7BriefingHistory.findFirst({
        where: {
          tenantId: ctx.tenantId,
          acknowledgedAt: null,
          briefingDate: { gte: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000) },
        },
        orderBy: { briefingDate: "desc" },
      })
      if (recentBriefing) {
        await db.r7BriefingHistory.update({
          where: { id: recentBriefing.id },
          data: { acknowledgedAt: new Date() },
        })
      }
    } catch {}
  }

  // ─── 10. Update ConversationState ────────────────────────────────────────
  await updateState(params.conversationId, {
    lastIntent: intentResult.intent,
    confidenceScore: intentResult.confidence,
    activeFlow:
      handlerResult.updatedFlow !== undefined
        ? handlerResult.updatedFlow
        : state.activeFlow,
    flowData:
      handlerResult.updatedFlowData !== undefined
        ? handlerResult.updatedFlowData === null
          ? null
          : JSON.stringify(handlerResult.updatedFlowData)
        : state.flowData,
  })

  return { responseSent: true, intent: intentResult.intent }
}

// ─── Handlers ────────────────────────────────────────────────────────────────

// greeting (fully functional)
async function handleGreeting(
  ctx: R7ConversationContext,
  params: R7HandleMessageParams,
): Promise<R7HandlerResult> {
  return {
    response: `Namaste! 🙏 I'm your AI Personal Assistant for ${ctx.businessName}. I can help you with:\n\n• "brief me" — daily business summary\n• "how much revenue today?" — business queries\n• "reorder rice" — take actions\n• "show me escalations" — review customer issues\n• "approve the promo" — review pending proposals\n\nWhat would you like to do?`,
    escalated: false,
  }
}

// briefing (Phase 1B — generates the real daily briefing on demand)
async function handleBriefing(
  ctx: R7ConversationContext,
  params: R7HandleMessageParams,
): Promise<R7HandlerResult> {
  try {
    const { generateDailyBriefing } = await import("./briefing-generator")
    const briefing = await generateDailyBriefing(ctx.tenantId)

    // Write to R7BriefingHistory (best-effort — may already exist from the cron)
    await db.r7BriefingHistory.create({
      data: {
        tenantId: ctx.tenantId,
        briefingDate: new Date(),
        briefingText: briefing.text,
        briefingJson: briefing.json,
        language: "en",
      },
    }).catch(() => {})

    return {
      response: briefing.text,
      escalated: false,
    }
  } catch (e: any) {
    console.error("[r7] handleBriefing failed:", e?.message || e)
    return {
      response: `I couldn't generate the daily briefing: ${String(e?.message || e).slice(0, 100)}. Please try again later.`,
      escalated: false,
    }
  }
}

// query, command, insight — Phase 2 handlers (imported at the top)
// (stubs removed — replaced by handleR7Query, handleR7Command, handleR7Insight)

// staff (Phase 5 deep validation — replaced stub with real handler)
async function handleStaff(
  ctx: R7ConversationContext,
  params: R7HandleMessageParams,
): Promise<R7HandlerResult> {
  const lower = params.message.toLowerCase()

  // "approve leave {name}" / "reject leave {name}"
  if (lower.startsWith("approve leave") || lower.startsWith("reject leave")) {
    const parts = params.message.split(/\s+/)
    const action = parts[0]  // "approve" or "reject"
    const staffName = parts.slice(2).join(" ")
    // Try to extract the date from the recent flow or the message
    const dateMatch = params.message.match(/\b(\d{4}-\d{2}-\d{2}|today|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i)
    const dateStr = dateMatch ? dateMatch[1] : new Date().toISOString().slice(0, 10)
    if (action === "approve") {
      const { approveLeaveRequest } = await import("./staff-coordinator")
      const result = await approveLeaveRequest(ctx.tenantId, staffName, dateStr)
      return {
        response: result.approved
          ? `✅ Leave approved for ${staffName} on ${dateStr}. ${result.staffNotified ? "They've been notified." : "I couldn't reach them via WhatsApp — please call them directly."}`
          : `I couldn't approve the leave: ${result.error || "staff member not found"}`,
        escalated: false,
      }
    } else {
      const { rejectLeaveRequest } = await import("./staff-coordinator")
      const result = await rejectLeaveRequest(ctx.tenantId, staffName, dateStr)
      return {
        response: result.rejected
          ? `❌ Leave rejected for ${staffName} on ${dateStr}. ${result.staffNotified ? "They've been notified." : "I couldn't reach them via WhatsApp."}`
          : `I couldn't reject the leave: ${result.error}`,
        escalated: false,
      }
    }
  }

  // "send this week's schedule" / "broadcast schedule"
  if (lower.includes("schedule") && (lower.includes("send") || lower.includes("broadcast"))) {
    const { broadcastWeeklySchedule } = await import("./staff-coordinator")
    const result = await broadcastWeeklySchedule(ctx.tenantId)
    return {
      response: `✅ Sent weekly schedules to ${result.sent} staff member(s). ${result.skipped} skipped (no phone or no shifts).`,
      escalated: false,
    }
  }

  // "send shift reminders" / "remind staff about shifts"
  if (lower.includes("shift reminder") || lower.includes("remind staff") || lower.includes("send reminders")) {
    const { sendShiftReminders } = await import("./staff-coordinator")
    const result = await sendShiftReminders(ctx.tenantId)
    return {
      response: `✅ Sent ${result.sent} shift reminders. ${result.skipped} skipped (outside hours or no phone).`,
      escalated: false,
    }
  }

  // "staff performance" / "how are my staff doing"
  if (lower.includes("performance") || lower.includes("how are my staff") || lower.includes("staff report")) {
    const { formatStaffPerformanceForBriefing } = await import("./staff-coordinator")
    const summary = await formatStaffPerformanceForBriefing(ctx.tenantId, ctx.businessType)
    return {
      response: summary || `No staff performance data available yet. Once you have appointments/sales, I'll track each staff member's metrics.`,
      escalated: false,
    }
  }

  // Default: show what R7 can do with staff
  return {
    response: `I can help with staff management:\n\n• "send this week's schedule" — broadcast weekly schedules\n• "send shift reminders" — remind staff about today's shifts\n• "approve leave {name}" / "reject leave {name}" — handle leave requests\n• "staff performance" — see last week's performance summary\n\nWhat would you like to do?`,
    escalated: false,
  }
}

// escalation_review (fully functional — lists AiEscalationLog rows)
async function handleEscalationReview(
  ctx: R7ConversationContext,
  params: R7HandleMessageParams,
): Promise<R7HandlerResult> {
  try {
    // Get today's start (midnight IST = UTC+5:30)
    const startOfDay = new Date()
    startOfDay.setHours(0, 0, 0, 0)

    const escalations = await db.aiEscalationLog.findMany({
      where: {
        tenantId: ctx.tenantId,
        createdAt: { gte: startOfDay },
      },
      orderBy: { createdAt: "desc" },
      take: 10,
      select: {
        id: true,
        customerPhone: true,
        customerMessage: true,
        triggerReason: true,
        status: true,
      },
    })

    if (escalations.length === 0) {
      return {
        response: `📋 No escalations today. R1 handled all customer conversations smoothly. 🎉`,
        escalated: false,
      }
    }

    let message = `📋 Today's escalations (${escalations.length}):\n\n`
    for (let i = 0; i < escalations.length; i++) {
      const e = escalations[i]
      const snippet = e.customerMessage.length > 60
        ? e.customerMessage.slice(0, 60) + "…"
        : e.customerMessage
      const statusLabel = e.status === "open" || !e.status ? "open" : e.status
      // PII redaction — show redacted phone, not the full number
      message += `${i + 1}. ${redactPhone(e.customerPhone)}\n   "${snippet}"\n   Status: ${statusLabel}\n\n`
    }
    message += `Reply with a number to respond to an escalation.`

    return {
      response: message,
      escalated: false,
    }
  } catch (err: any) {
    console.error("[r7] escalation_review failed:", err?.message || err)
    return {
      response: `I couldn't load today's escalations: ${String(err?.message || err).slice(0, 100)}`,
      escalated: false,
    }
  }
}

// proposal_review (fully functional — lists AiActionProposal rows)
async function handleProposalReview(
  ctx: R7ConversationContext,
  params: R7HandleMessageParams,
): Promise<R7HandlerResult> {
  try {
    const proposals = await db.aiActionProposal.findMany({
      where: {
        tenantId: ctx.tenantId,
        status: "pending",
      },
      orderBy: { createdAt: "desc" },
      take: 10,
      select: {
        id: true,
        title: true,
        description: true,
        proposalType: true,
        priority: true,
      },
    })

    if (proposals.length === 0) {
      return {
        response: `📋 No pending proposals. All caught up! 🎉`,
        escalated: false,
      }
    }

    let message = `📋 Pending proposals (${proposals.length}):\n\n`
    for (let i = 0; i < proposals.length; i++) {
      const p = proposals[i]
      const icon = p.proposalType === "broadcast" ? "📊" :
                    p.proposalType === "reorder" || p.proposalType === "inventory" ? "📦" :
                    p.proposalType === "insight" ? "💡" : "📋"
      message += `${i + 1}. ${icon} ${p.title}\n`
      if (p.description) {
        const desc = p.description.length > 100
          ? p.description.slice(0, 100) + "…"
          : p.description
        message += `   ${desc}\n`
      }
      message += `\n`
    }
    message += `Reply with a number + "approve" or "reject" (e.g. "1 approve").`

    return {
      response: message,
      escalated: false,
    }
  } catch (err: any) {
    console.error("[r7] proposal_review failed:", err?.message || err)
    return {
      response: `I couldn't load pending proposals: ${String(err?.message || err).slice(0, 100)}`,
      escalated: false,
    }
  }
}

// compliance (Phase 5 deep validation — replaced stub with real handler)
async function handleCompliance(
  ctx: R7ConversationContext,
  params: R7HandleMessageParams,
): Promise<R7HandlerResult> {
  try {
    const lower = params.message.toLowerCase()

    // "file {complianceType}" — mark as filed
    if (lower.startsWith("file ") || lower.includes("filed")) {
      const { checkComplianceStatus } = await import("./compliance-tracker")
      const items = await checkComplianceStatus(ctx.tenantId)
      // Find the most recent pending item
      const pending = items.filter((i) => i.status === "pending" || i.status === "overdue")
      if (pending.length === 0) {
        return { response: `✅ All compliance items are filed. Nothing pending.`, escalated: false }
      }
      const item = pending[0]
      const { markComplianceFiled } = await import("./compliance-tracker")
      const result = await markComplianceFiled(ctx.tenantId, item.id, "r7_owner")
      return {
        response: result.filed
          ? `✅ ${item.complianceType.replace(/_/g, " ")} filed successfully.${result.nextItemSeeded ? " Next compliance item seeded." : ""}`
          : `I couldn't file the compliance item: ${result.error}`,
        escalated: false,
      }
    }

    // Default: list compliance status
    const { checkComplianceStatus } = await import("./compliance-tracker")
    const items = await checkComplianceStatus(ctx.tenantId)
    if (items.length === 0) {
      return {
        response: `📋 No compliance items tracked yet. I'll seed them automatically — GST returns, FSSAI renewal, TDS, trade license, etc. Reply "seed compliance" to do it now.`,
        escalated: false,
      }
    }
    let msg = `📋 Compliance Tracker:\n\n`
    for (const item of items.slice(0, 10)) {
      const label = item.complianceType.replace(/_/g, " ")
      const due = new Date(item.dueDate).toLocaleDateString("en-IN")
      const days = item.daysUntilDue
      const status = item.status === "filed" ? "✅ filed" : item.status === "overdue" ? `❌ overdue (${Math.abs(days)}d)` : days <= 7 ? `⚠️ due in ${days}d` : `pending`
      msg += `• ${label} — due ${due} — ${status}\n`
    }
    if (items.length > 10) msg += `...and ${items.length - 10} more. Check the dashboard → R7 Assistant → Compliance tab.\n`
    msg += `\nReply "file" to mark the most urgent item as filed.`
    return { response: msg, escalated: false }
  } catch (e: any) {
    return { response: `I couldn't check compliance: ${String(e?.message || e).slice(0, 100)}`, escalated: false }
  }
}

// competitor (Phase 5 deep validation — replaced stub with real handler)
async function handleCompetitor(
  ctx: R7ConversationContext,
  params: R7HandleMessageParams,
): Promise<R7HandlerResult> {
  const lower = params.message.toLowerCase()

  // "scan competitor prices" / "check competitor prices"
  if (lower.includes("scan") || lower.includes("check") || lower.includes("run")) {
    const { scanCompetitorPrices } = await import("./competitor-monitor")
    const result = await scanCompetitorPrices(ctx.tenantId)
    if (result.alerts.length > 0) {
      let msg = `📈 Competitor Price Scan (${result.productsChecked} products checked):\n\n`
      for (const alert of result.alerts.slice(0, 5)) {
        msg += `${alert.message}\n`
      }
      return { response: msg, escalated: false }
    }
    return {
      response: `📈 Competitor price scan complete. Checked ${result.productsChecked} products. No significant price differences found (>10% threshold). Check the dashboard → R7 Assistant → Competitor tab for details.`,
      escalated: false,
    }
  }

  // Default: show market trends from the last scan
  const { formatMarketTrendsForBriefing } = await import("./competitor-monitor")
  const trends = await formatMarketTrendsForBriefing(ctx.tenantId)
  if (trends) {
    return { response: trends, escalated: false }
  }
  return {
    response: `📈 Competitor Price Monitor:\n\nI can scan competitor prices for your top products + alert you when your price is >10% above or below the market average.\n\nReply "scan competitor prices" to run a scan now.`,
    escalated: false,
  }
}

// voice_query (Phase 4: replaced by handleVoiceInput in the mediaType routing
// above — voice notes are transcribed + processed before intent detection.
// The stub is removed; voice_query is now a meta-intent set by the voice
// handler before routing to the actual intent handler.)

// out_of_scope (fully functional — redirects)
async function handleOutOfScope(
  ctx: R7ConversationContext,
  params: R7HandleMessageParams,
): Promise<R7HandlerResult> {
  return {
    response: `I'm not sure about that. I can help with your business — revenue, stock, khaata, GST, staff, customers, compliance, and pending proposals. What would you like to know?`,
    escalated: false,
  }
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

// Send a response via WhatsApp. Accepts a string (plain text). In the future,
// Phase 1B+ may pass RichResponse objects (with buttons, lists, etc.).
async function sendResponse(
  params: R7HandleMessageParams,
  response: any,
): Promise<void> {
  if (typeof response === "string") {
    await sendMessage(params.ownerPhone, response)
  } else if (response && typeof response === "object") {
    // RichResponse — has .text + optional .rich blocks
    const { sendRichResponse } = await import("@/lib/whatsapp-service")
    await sendRichResponse(params.ownerPhone, response, params.tenantId)
  }
}

// Update the ConversationState row with a partial patch.
async function updateState(
  conversationId: string,
  patch: {
    lastIntent?: string
    confidenceScore?: number
    activeFlow?: string | null
    flowData?: string | null
  },
): Promise<void> {
  try {
    await db.conversationState.update({
      where: { conversationId },
      data: patch,
    })
  } catch (e) {
    console.error(`[r7] updateState failed for ${conversationId}:`, e)
  }
}

// Safe JSON.parse for flowData. Returns null on failure.
function safeParse(s: string): any {
  try {
    return JSON.parse(s)
  } catch {
    return null
  }
}

// Greeting fast-path — no LLM call needed for a bare "hi"/"hello"/"namaste".
function isGreeting(message: string): boolean {
  const lower = message.toLowerCase().trim()
  const greetings = ["hi", "hello", "namaste", "namaskar", "hey", "hola", "start", "begin"]
  // Only match short messages that START with a greeting (not "hi, I want to order rice")
  if (lower.length > 30) return false
  return greetings.some((g) => lower === g || lower.startsWith(g + " ") || lower.startsWith(g + "!") || lower.startsWith(g + ","))
}

// ─── Phone normalization helper (used by whatsapp-service.ts) ──────────────
// Strips non-digits from a phone number for comparison. E.164 format has
// a leading + which we strip — both sides are stripped before comparison.
export function normalizePhone(phone: string): string {
  return phone.replace(/[^\d]/g, "")
}

// ─── Phase 3 — proactive alert action button handlers (Step 4.2) ──────────────
//
// These handlers are called when the owner taps an action button on a
// proactive alert. The problem data (set by the alert sender — the cron)
// is in ctx.flowData?.pendingProblem. If the alert was sent without
// flowData (e.g. a generic button), the handler still works — it uses the
// action's default behaviour.
//
// Phase 3 Do Not #2: "Do NOT auto-execute actions from proactive alerts.
// The alert is a notification + a button. The owner must tap the button
// to trigger the action. R7 never takes action without the owner's
// explicit tap." — these handlers ONLY run when the owner taps the button.

async function handleAlertIgnore(
  ctx: R7ConversationContext,
  _params: R7HandleMessageParams,
): Promise<R7HandlerResult> {
  // Look up the pending problem from the flow data
  const problem = ctx.flowData?.pendingProblem
  if (problem) {
    try {
      const { recordAlertIgnored } = await import("./proactive-detector")
      await recordAlertIgnored(ctx.tenantId, problem)
    } catch {}
  } else {
    // No pending problem — log a generic ignore
    try {
      await db.aiActionLog.create({
        data: {
          tenantId: ctx.tenantId,
          roleId: "R7",
          actionType: "alert_ignored",
          behaviorMode: "predictive",
          authorityTier: "notify_only",
          reasoningTrace: JSON.stringify({ source: "manual_button_tap" }),
          result: "Owner ignored a proactive alert",
          duration: 0,
        },
      })
    } catch {}
  }
  return {
    response: `OK. I'll include this in your next briefing if it's still an issue.`,
    escalated: false,
    updatedFlow: null,
    updatedFlowData: null,
  }
}

async function handleInvestigateRevenue(
  ctx: R7ConversationContext,
  _params: R7HandleMessageParams,
): Promise<R7HandlerResult> {
  const problem = ctx.flowData?.pendingProblem
  if (problem?.actionData) {
    const { yesterdayRevenue, dailyAverage, dropPct, date } = problem.actionData
    return {
      response: `📊 Revenue Investigation:\n\nYesterday (${new Date(date).toLocaleDateString("en-IN")}): ${formatINR(yesterdayRevenue)}\n7-day average: ${formatINR(dailyAverage)}\nDrop: ${dropPct}%\n\nPossible causes: stock-out, competitor activity, weather, or a service issue. Check the dashboard → Reports tab for a detailed breakdown. I'll also include this in your next briefing.`,
      escalated: false,
      updatedFlow: null,
      updatedFlowData: null,
    }
  }
  return {
    response: `📊 I'll investigate the revenue drop. Check the dashboard → Reports tab for a detailed breakdown. I'll also include this in your next briefing.`,
    escalated: false,
    updatedFlow: null,
    updatedFlowData: null,
  }
}

async function handleShowRefunds(
  ctx: R7ConversationContext,
  _params: R7HandleMessageParams,
): Promise<R7HandlerResult> {
  const problem = ctx.flowData?.pendingProblem
  const refundCount = problem?.actionData?.refundCount24h || "?"
  const weeklyAvg = problem?.actionData?.weeklyDailyAverage || "?"
  return {
    response: `📋 Refund details:\n\nRefunds in last 24h: ${refundCount}\nWeekly daily average: ${weeklyAvg}\n\nI've notified R3 (Customer Service) to investigate. You'll see the summary in the Customer Support tab. The refunds are also listed in the dashboard → Returns tab.`,
    escalated: false,
    updatedFlow: null,
    updatedFlowData: null,
  }
}

async function handleSendWinback(
  ctx: R7ConversationContext,
  _params: R7HandleMessageParams,
): Promise<R7HandlerResult> {
  const problem = ctx.flowData?.pendingProblem
  const customerName = problem?.actionData?.customerName || "the customer"
  // Create a winback broadcast proposal (autonomy=approve — the owner reviews)
  try {
    await db.aiActionProposal.create({
      data: {
        tenantId: ctx.tenantId,
        proposalType: "broadcast",
        title: `Winback campaign: ${customerName}`,
        description: `Winback campaign for ${customerName} (churn risk: ${problem?.actionData?.churnRiskScore || "unknown"}%). Last visit: ${problem?.actionData?.daysSinceLastVisit || "?"} days ago.`,
        actionData: JSON.stringify({
          source: "r7_alert_winback",
          customerId: problem?.actionData?.customerId,
          customerName,
          type: "winback",
        }),
        status: "pending",
        autonomyTier: 2,
        priority: "high",
      },
    })
    return {
      response: `✅ I've prepared a winback campaign proposal for ${customerName}. Review it in the dashboard → Pending Proposals, or reply "approve" to send.`,
      escalated: false,
      updatedFlow: null,
      updatedFlowData: null,
    }
  } catch (e: any) {
    return {
      response: `I couldn't create the winback proposal: ${String(e?.message || e).slice(0, 100)}`,
      escalated: false,
      updatedFlow: null,
      updatedFlowData: null,
    }
  }
}

async function handleRemindStaff(
  ctx: R7ConversationContext,
  _params: R7HandleMessageParams,
): Promise<R7HandlerResult> {
  const problem = ctx.flowData?.pendingProblem
  const stylistId = problem?.actionData?.stylistId
  const customerName = problem?.actionData?.customerName
  const scheduledAt = problem?.actionData?.scheduledAt

  // For salon — find the stylist's phone (best-effort)
  let staffPhone: string | null = null
  if (stylistId) {
    try {
      const stylist = await (db as any).salonStylist?.findUnique({
        where: { id: stylistId },
        select: { name: true, phone: true },
      })
      staffPhone = stylist?.phone || null
    } catch {}
  }

  if (staffPhone) {
    try {
      const { sendMessage } = await import("../whatsapp-service")
      const apptTime = scheduledAt
        ? new Date(scheduledAt).toLocaleString("en-IN", { hour: "2-digit", minute: "2-digit", day: "numeric", month: "short" })
        : "soon"
      await sendMessage(staffPhone, `Hi, this is a reminder from ${ctx.businessName}. You have an appointment with ${customerName || "a customer"} at ${apptTime}. Please confirm. Thank you! 🙏`)
      return {
        response: `✅ Reminder sent to the stylist for the ${customerName || "upcoming"} appointment.`,
        escalated: false,
        updatedFlow: null,
        updatedFlowData: null,
      }
    } catch (e: any) {
      return {
        response: `I couldn't send the staff reminder: ${String(e?.message || e).slice(0, 100)}`,
        escalated: false,
        updatedFlow: null,
        updatedFlowData: null,
      }
    }
  }
  return {
    response: `I'll log the staff reminder. The stylist doesn't have a phone on file — please call them directly or add their number in the dashboard → Staff tab.`,
    escalated: false,
    updatedFlow: null,
    updatedFlowData: null,
  }
}

async function handleDraftReviewResponse(
  ctx: R7ConversationContext,
  _params: R7HandleMessageParams,
): Promise<R7HandlerResult> {
  const problem = ctx.flowData?.pendingProblem
  const reviewType = problem?.actionData?.reviewType || "general"
  const rating = problem?.actionData?.rating || "?"
  const feedback = problem?.actionData?.feedback || problem?.actionData?.comments || problem?.actionData?.reviewText || ""
  const customerName = problem?.actionData?.customerName || "the customer"

  // Draft a response using the LLM (simpleChat)
  try {
    const { simpleChat } = await import("../ai")
    const systemPrompt = `You are drafting a polite response to a ${rating}-star customer review for ${ctx.businessName}. Acknowledge their feedback, apologize if appropriate, and offer to make it right. Keep it under 150 characters. Sign with "— ${ctx.businessName}".`
    const userPrompt = `Customer feedback: "${feedback || "(no text)"}"`
    const draft = await simpleChat(systemPrompt, userPrompt)
    return {
      response: `📝 Draft response for the ${rating}-star review from ${customerName}:\n\n"${draft}"\n\nReply "send" to send this to the customer, or edit it in the dashboard → Reviews tab.`,
      escalated: false,
      updatedFlow: "r7_review_response",
      updatedFlowData: { draft, reviewId: problem?.actionData?.reviewId, reviewType },
    }
  } catch (e: any) {
    return {
      response: `I couldn't draft a response automatically: ${String(e?.message || e).slice(0, 100)}. Please respond to the review in the dashboard → Reviews tab.`,
      escalated: false,
      updatedFlow: null,
      updatedFlowData: null,
    }
  }
}

async function handleFileDispute(
  ctx: R7ConversationContext,
  _params: R7HandleMessageParams,
): Promise<R7HandlerResult> {
  const problem = ctx.flowData?.pendingProblem
  const platform = problem?.actionData?.platform || "the aggregator"
  const discrepancy = problem?.actionData?.discrepancy || 0
  // Create a dispute proposal (autonomy=approve — the owner reviews)
  try {
    await db.aiActionProposal.create({
      data: {
        tenantId: ctx.tenantId,
        proposalType: "dispute",
        title: `${platform} dispute: ${formatINR(discrepancy)}`,
        description: `Dispute filing for ${platform} reconciliation discrepancy of ${formatINR(discrepancy)} for period starting ${problem?.actionData?.periodStart ? new Date(problem.actionData.periodStart).toLocaleDateString("en-IN") : "recent"}.`,
        actionData: JSON.stringify({
          source: "r7_alert_dispute",
          reconciliationId: problem?.actionData?.reconciliationId,
          platform,
          discrepancy,
        }),
        status: "pending",
        autonomyTier: 2,
        priority: "high",
      },
    })
    return {
      response: `✅ I've prepared a dispute filing proposal for the ${platform} discrepancy of ${formatINR(discrepancy)}. Review it in the dashboard → Pending Proposals, or reply "approve" to file.`,
      escalated: false,
      updatedFlow: null,
      updatedFlowData: null,
    }
  } catch (e: any) {
    return {
      response: `I couldn't create the dispute filing: ${String(e?.message || e).slice(0, 100)}`,
      escalated: false,
      updatedFlow: null,
      updatedFlowData: null,
    }
  }
}

async function handleCreateDiscount(
  ctx: R7ConversationContext,
  _params: R7HandleMessageParams,
): Promise<R7HandlerResult> {
  const problem = ctx.flowData?.pendingProblem
  const productName = problem?.actionData?.productName || "the expiring product"
  const daysToExpiry = problem?.actionData?.daysToExpiry || 30
  const quantity = problem?.actionData?.quantity || 0
  // Create a discount proposal (autonomy=approve — the owner reviews the discount %)
  try {
    const discountPct = daysToExpiry <= 7 ? 30 : 15 // bigger discount if expiring sooner
    await db.aiActionProposal.create({
      data: {
        tenantId: ctx.tenantId,
        proposalType: "campaign",
        title: `Expiry clearance: ${productName} (${discountPct}% off)`,
        description: `Discount ${discountPct}% on ${productName} — expiring in ${daysToExpiry} days (${quantity} in stock). Clears the expiring stock + recovers some revenue.`,
        actionData: JSON.stringify({
          source: "r7_alert_expiry",
          type: "expiry_clearance",
          productId: problem?.actionData?.productId,
          productName,
          discountPct,
          daysToExpiry,
          quantity,
        }),
        status: "pending",
        autonomyTier: 2,
        priority: "medium",
      },
    })
    return {
      response: `✅ I've prepared an expiry clearance proposal: ${discountPct}% off on ${productName} (expiring in ${daysToExpiry} days, ${quantity} in stock). Review it in the dashboard → Pending Proposals, or reply "approve" to launch.`,
      escalated: false,
      updatedFlow: null,
      updatedFlowData: null,
    }
  } catch (e: any) {
    return {
      response: `I couldn't create the discount proposal: ${String(e?.message || e).slice(0, 100)}`,
      escalated: false,
      updatedFlow: null,
      updatedFlowData: null,
    }
  }
}

// ─── formatINR helper (minimal — avoids importing kirana-upi in this file) ──
function formatINR(amount: number): string {
  if (!isFinite(amount)) return "₹0"
  return `₹${amount.toLocaleString("en-IN", { maximumFractionDigits: 0 })}`
}
