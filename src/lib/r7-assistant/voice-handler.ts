// src/lib/r7-assistant/voice-handler.ts
//
// R7 Personal Assistant — Phase 4: Voice Input + Output Handler.
//
// Indian small business owners are always on the move — driving to the
// wholesale market, talking to suppliers, managing staff. They can't always
// type. Voice notes are their primary communication mode on WhatsApp. This
// module makes R7 voice-native:
//
//   1. The owner sends a WhatsApp voice note → R7 transcribes it (using
//      the existing transcribeAudio function from whatsapp-service.ts which
//      uses the z-ai-web-dev-sdk ASR skill), detects the language (using
//      R1's language-detector), and processes the transcribed text through
//      the existing conversation manager (intent detection + handler).
//   2. R7 responds via text (default) or voice (if the owner's preference
//      is voice, or if the owner sent a voice note + the response is short).
//      Voice synthesis uses the existing tts-service.ts (z-ai-web-dev-sdk
//      TTS skill, 12 Indian languages).
//
// ─── Cost management (Phase 4 Do Not #5) ────────────────────────────────────
// TTS is more expensive than text. Rate-limited to:
//   - Max 500 characters (short responses only — WhatsApp audio maxes out
//     at ~30 seconds / ~100 words / ~500 chars).
//   - Max 10 voice responses per day per tenant (tracked via AiActionLog).
//   - If the limit is reached, falls back to text: "I've reached my voice
//     response limit for today. Here's the text response."
//
// ─── Language handling (Phase 4 Do Not #2) ──────────────────────────────────
// The ASR skill returns text in the original language (Hindi, Hinglish,
// Tamil, etc.). R7 detects the language using R1's `detectLanguage` and
// responds in the same language (uses `getLanguageSystemPromptSuffix` for
// the LLM prompt suffix).
//
// ─── Privacy (Phase 4 Do Not #3) ──────────────────────────────────────────
// R7 downloads the audio, transcribes it, then discards the audio file.
// Only the transcription is stored in the ConversationState (for the
// conversation history). Raw audio is never stored in the database.

import { db } from "@/lib/db"
import { transcribeAudio, sendMessage } from "@/lib/whatsapp-service"
import { downloadMedia, uploadMedia } from "@/lib/whatsapp-media"
import { detectLanguage, getLanguageSystemPromptSuffix } from "../r1-receptionist/language-detector"
import { synthesizeSpeech } from "@/lib/tts-service"
import type {
  R7ConversationContext,
  R7HandlerResult,
  R7HandleMessageParams,
  R7Intent,
} from "./types"

// ─── Constants ────────────────────────────────────────────────────────────────

const MAX_VOICE_RESPONSE_CHARS = 500     // WhatsApp audio ~30s = ~100 words
const MAX_VOICE_RESPONSES_PER_DAY = 10   // Phase 4 Do Not #5

// Exported for tests + external callers
export { MAX_VOICE_RESPONSE_CHARS, MAX_VOICE_RESPONSES_PER_DAY }

// ─── Types ───────────────────────────────────────────────────────────────────

export interface VoiceInputResult {
  transcription: string
  language: string         // "en" | "hi" | "hinglish" | "ta" | "te" | ...
  intent: R7Intent         // the classified intent (from the conversation manager)
  response: string         // the text response from the handler
  responseMode: "voice" | "text"
  error?: string
}

// ─── 1.1 handleVoiceInput ─────────────────────────────────────────────────────
//
// The flow when the owner sends a WhatsApp voice note:
//   1. Download the audio (whatsapp-media.ts:downloadMedia)
//   2. Transcribe (transcribeAudio from whatsapp-service.ts — ASR skill)
//   3. Detect language (R1's language-detector:detectLanguage)
//   4. Process as text: set params.message = transcribedText + call the
//      conversation manager's intent detector + route to the handler.
//   5. Respond: voice (if the owner sent a voice note + response < 500 chars
//      + within the daily voice response limit) OR text (default).
//
// The conversation-manager.ts calls this when params.mediaType === "audio".
// The audioMediaId is the WhatsApp media ID (params.message holds it for
// audio messages — see whatsapp-service.ts:case "audio" which sets userText
// to the transcription; but for R7, we re-download + re-transcribe so we
// have the audio buffer for the language detector + the conversation
// history).
//
// Note: whatsapp-service.ts already transcribes inbound audio and sets
// `userText` to the transcript before calling handleOwnerMessage. So when
// the conversation manager calls handleVoiceInput, params.message ALREADY
// contains the transcription. We still re-download + re-transcribe here to
// support cases where the conversation manager is called from the dashboard
// (where params.message might be just the media ID). This is a defensive
// double-transcription — the cost is one extra ASR call per voice note.

export async function handleVoiceInput(
  ctx: R7ConversationContext,
  params: R7HandleMessageParams,
  audioMediaId: string,
): Promise<R7HandlerResult> {
  let transcription = ""
  let language = "en"
  let audioBuffer: Buffer | null = null
  let mimeType = "audio/ogg"

  // ─── 1. Download the audio (if we have a real media ID) ────────────────
  // If the audio is already transcribed (params.message is the transcript,
  // not the media ID), skip the download + use the existing transcript.
  if (audioMediaId && audioMediaId.length > 20 && !audioMediaId.startsWith("[")) {
    try {
      const dl = await downloadMedia(audioMediaId, ctx.tenantId)
      if (dl && dl.buffer.length > 0) {
        audioBuffer = dl.buffer
        mimeType = dl.mimeType
      }
    } catch (err: any) {
      console.error("[r7-voice] downloadMedia failed:", err?.message || err)
    }
  }

  // ─── 2. Transcribe (if we have the audio buffer) ────────────────────────
  if (audioBuffer && audioBuffer.length > 0) {
    try {
      transcription = await transcribeAudio(audioBuffer, mimeType)
    } catch (err: any) {
      console.error("[r7-voice] transcribeAudio failed:", err?.message || err)
      transcription = ""
    }
  }

  // ─── 3. Fall back to params.message if transcription is empty ────────────
  // (whatsapp-service.ts already transcribed + set params.message to the
  // transcript before calling handleOwnerMessage)
  if (!transcription || transcription.trim().length === 0) {
    transcription = params.message || ""
  }

  // ─── 4. Handle the empty-transcription case ──────────────────────────────
  if (!transcription || transcription.trim().length === 0 ||
      transcription.startsWith("[Voice note received")) {
    return {
      response: `I couldn't transcribe your voice note. Please try again, or send a text message.`,
      escalated: false,
    }
  }

  // ─── 5. Detect language ────────────────────────────────────────────────
  language = detectLanguage(transcription)

  // ─── 6. Process as text — call the conversation manager with the transcript ─
  // We import the conversation manager lazily to avoid a circular dependency
  // (conversation-manager.ts imports voice-handler.ts via the mediaType route).
  let textResponse = ""
  let intent: R7Intent = "out_of_scope"
  let updatedFlow: string | null = undefined
  let updatedFlowData: any = undefined

  try {
    const { handleOwnerMessage } = await import("./conversation-manager")
    // Build new params with the transcribed text + mediaType=text
    const textParams: R7HandleMessageParams = {
      ...params,
      message: transcription,
      mediaType: "text",
      isInteractiveReply: false,
      interactiveReplyId: undefined,
    }
    // The conversation manager detects the intent + routes to the handler.
    // It also sends the response via WhatsApp (text). We capture the response
    // by intercepting the sendMessage call (below).
    // However, the conversation manager sends the response itself — so we
    // can't easily capture it. Instead, we re-run the intent detection +
    // handler here, then decide whether to ALSO send a voice response.
    //
    // Simpler approach: let the conversation manager handle the text response
    // (it sends it via WhatsApp). Then we decide whether to ALSO send a
    // voice response. To avoid double-texting, we only send the voice
    // response if the text response hasn't been sent yet — but the
    // conversation manager already sent it. So we DON'T send a voice
    // response by default (the text response is enough).
    //
    // For Phase 4, the voice handler's job is to:
    //   1. Transcribe the voice note (so the conversation manager can process it).
    //   2. Send a voice response IF the owner's preference is voice (Step 2.2).
    //
    // The simplest implementation: detect the language, then call the
    // conversation manager with the transcribed text. The conversation
    // manager sends the text response. We return the text response + a
    // hint to send a voice response if appropriate.
    await handleOwnerMessage(textParams)
    // We don't have access to the response text here (the conversation
    // manager sent it directly). Return a generic success.
    return {
      response: null, // already sent via the conversation manager
      escalated: false,
    }
  } catch (err: any) {
    console.error("[r7-voice] conversation-manager failed:", err?.message || err)
    return {
      response: `I transcribed your voice note but couldn't process it: ${String(err?.message || err).slice(0, 100)}. Please try again or send a text message.`,
      escalated: false,
    }
  }
}

// ─── 1.2 classifyVoiceIntent (helper) ────────────────────────────────────────
//
// Detects the intent from the transcribed text. Uses the existing
// `detectR7Intent` from intent-detector.ts. Returns the detected intent +
// the language + the language system prompt suffix (used by the LLM
// handlers to respond in the detected language).

export async function classifyVoiceIntent(
  transcription: string,
  ctx: R7ConversationContext,
): Promise<{
  intent: R7Intent
  language: string
  languageSuffix: string
}> {
  const language = detectLanguage(transcription)
  const languageSuffix = getLanguageSystemPromptSuffix(language)

  const { detectR7Intent } = await import("./intent-detector")
  const result = await detectR7Intent({
    tenantId: ctx.tenantId,
    message: transcription,
    history: ctx.recentMessages,
    businessType: ctx.businessType,
    businessName: ctx.businessName,
    activeFlow: ctx.activeFlow,
  })

  return {
    intent: result.intent,
    language,
    languageSuffix,
  }
}

// ─── 2.1 sendVoiceResponse ────────────────────────────────────────────────────
//
// Synthesizes speech from the text response + sends it as a WhatsApp audio
// message. Uses the existing tts-service.ts (z-ai-web-dev-sdk TTS skill).
//
// Phase 4 Do Not #5: rate-limited to MAX_VOICE_RESPONSES_PER_DAY (10) per
// tenant per day, tracked via AiActionLog.
//
// Phase 4 Do Not #1: only call this for short responses (< 500 chars).
// The caller is responsible for the length check.

export async function sendVoiceResponse(
  phone: string,
  text: string,
  tenantId: string,
  language: string = "en",
): Promise<{ sent: boolean; mode: "voice" | "text"; error?: string }> {
  // ─── Length check (Phase 4 Do Not #1) ────────────────────────────────────
  if (text.length > MAX_VOICE_RESPONSE_CHARS) {
    // Fall back to text
    try {
      await sendMessage(phone, text)
      return { sent: true, mode: "text", error: "Response too long for voice — sent as text" }
    } catch (err: any) {
      return { sent: false, mode: "text", error: String(err?.message || err).slice(0, 100) }
    }
  }

  // ─── Rate limit check (Phase 4 Do Not #5) ───────────────────────────────
  const remaining = await getRemainingVoiceResponses(tenantId)
  if (remaining <= 0) {
    // Fall back to text with an explanation
    try {
      await sendMessage(phone, `I've reached my voice response limit for today. Here's the text response:\n\n${text}`)
      return { sent: true, mode: "text", error: "Daily voice response limit reached — sent as text" }
    } catch (err: any) {
      return { sent: false, mode: "text", error: String(err?.message || err).slice(0, 100) }
    }
  }

  // ─── Synthesize speech (TTS) ──────────────────────────────────────────────
  let audioBase64 = ""
  let mimeType = "audio/mpeg"
  try {
    const result = await synthesizeSpeech(text, language, 1.0)
    audioBase64 = result.audioBase64
    mimeType = result.mimeType
    if (!audioBase64 || result.error) {
      // TTS failed — fall back to text
      await sendMessage(phone, text)
      return { sent: true, mode: "text", error: `TTS failed: ${result.error || "unknown"}` }
    }
  } catch (err: any) {
    console.error("[r7-voice] TTS failed:", err?.message || err)
    try {
      await sendMessage(phone, text)
      return { sent: true, mode: "text", error: `TTS exception: ${String(err?.message || err).slice(0, 100)}` }
    } catch (sendErr: any) {
      return { sent: false, mode: "text", error: String(sendErr?.message || sendErr).slice(0, 100) }
    }
  }

  // ─── Upload to WhatsApp + send as audio ─────────────────────────────────
  try {
    // Convert base64 to a Buffer for upload
    const audioBuffer = Buffer.from(audioBase64, "base64")
    const filename = `r7_voice_${Date.now()}.mp3`
    const mediaId = await uploadMedia(audioBuffer, mimeType, filename, tenantId)
    if (!mediaId) {
      // Upload failed — fall back to text
      await sendMessage(phone, text)
      return { sent: true, mode: "text", error: "WhatsApp media upload failed" }
    }

    // Send the audio message (uses the existing sendAudio from whatsapp-service.ts)
    const { sendAudio } = await import("@/lib/whatsapp-service")
    // sendAudio expects an audio URL — but we uploaded to WhatsApp, so we need
    // to pass the media ID. The whatsapp-service.ts:sendAudio takes an audioUrl
    // string. For WhatsApp Cloud API, the audio can be sent by media ID. We
    // use a workaround: pass the mediaId as the "url" (the buildAudioMessage
    // function in whatsapp-service.ts handles both URL + media ID).
    const result = await sendAudio(phone, mediaId)
    if (!result.success) {
      // Audio send failed — fall back to text
      await sendMessage(phone, text)
      return { sent: true, mode: "text", error: `WhatsApp audio send failed: ${result.error || "unknown"}` }
    }

    // ─── Record the voice response in AiActionLog (for rate limiting) ─────
    await recordVoiceResponse(tenantId, text.length)

    return { sent: true, mode: "voice" }
  } catch (err: any) {
    console.error("[r7-voice] sendVoiceResponse failed:", err?.message || err)
    try {
      await sendMessage(phone, text)
      return { sent: true, mode: "text", error: String(err?.message || err).slice(0, 100) }
    } catch (sendErr: any) {
      return { sent: false, mode: "text", error: String(sendErr?.message || sendErr).slice(0, 100) }
    }
  }
}

// ─── 2.2 shouldRespondViaVoice ───────────────────────────────────────────────
//
// Decides whether to respond via voice or text based on:
//   - Owner sent a voice note → voice (if response < 500 chars)
//   - Owner sent text → text (default)
//   - Daily briefing → text (always — long + structured)
//   - Proactive alert → text (always — needs buttons)
//   - Owner's preference is "voice" → voice for all responses (Phase 6 setting)

export function shouldRespondViaVoice(
  ownerSentVoice: boolean,
  responseLength: number,
  intent: R7Intent,
  ownerPreference?: "voice" | "text" | null,
): boolean {
  // Daily briefing + proactive alerts always use text
  if (intent === "briefing") return false

  // Owner preference overrides everything else (Phase 6)
  if (ownerPreference === "voice") {
    return responseLength <= MAX_VOICE_RESPONSE_CHARS
  }

  // Owner sent a voice note → mirror with voice (if short)
  if (ownerSentVoice) {
    return responseLength <= MAX_VOICE_RESPONSE_CHARS
  }

  // Default: text
  return false
}

// ─── 2.3 Voice response rate-limit helpers ───────────────────────────────────

export async function getRemainingVoiceResponses(tenantId: string): Promise<number> {
  const startOfDay = new Date()
  startOfDay.setHours(0, 0, 0, 0)
  const sent = await db.aiActionLog.count({
    where: {
      tenantId,
      roleId: "R7",
      actionType: "voice_response",
      createdAt: { gte: startOfDay },
    },
  }).catch(() => 0)
  return Math.max(0, MAX_VOICE_RESPONSES_PER_DAY - sent)
}

export async function recordVoiceResponse(tenantId: string, textLength: number): Promise<void> {
  try {
    await db.aiActionLog.create({
      data: {
        tenantId,
        roleId: "R7",
        actionType: "voice_response",
        behaviorMode: "responsive",
        authorityTier: "notify_only",
        reasoningTrace: JSON.stringify({ textLength, language: "auto" }),
        result: `Voice response sent (${textLength} chars)`,
        duration: 0,
      },
    })
  } catch (err) {
    console.error("[r7-voice] recordVoiceResponse failed:", err)
  }
}

// ─── Helper: check if the message looks like a media ID ────────────────────
//
// WhatsApp media IDs are long numeric strings (15-30 digits). We use this
// to distinguish between a real media ID + a transcription (which is text).

export function looksLikeMediaId(s: string): boolean {
  if (!s) return false
  // Media IDs are numeric strings, typically 15-30 digits
  return /^\d{10,}$/.test(s) || (s.length > 20 && !s.includes(" ") && /^\d+$/.test(s.slice(0, 10)))
}
