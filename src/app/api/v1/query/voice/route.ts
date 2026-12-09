import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { transcribeAudio } from "@/lib/asr-service"
import { synthesizeSpeech } from "@/lib/tts-service"
import { ragQuery } from "@/lib/ai"
import { db } from "@/lib/db"

export const runtime = "nodejs"
export const maxDuration = 60

// ─── POST /api/v1/query/voice ───────────────────────────────────────────────
// Accepts: multipart/form-data with:
//   - audio (required): the audio file (webm, mp4, wav, ogg)
//   - mimeType (optional): the audio MIME type (default "audio/webm")
//   - chatbotId (optional)
//   - sessionId (optional)
//   - channel (optional, default "widget")
//   - includeTTS (optional, default true): whether to generate a voice reply
//   - language (optional, default "en"): language for TTS
//
// Pipeline:
//   1. Transcribe the audio via Z.AI ASR
//   2. Run the transcribed text through ragQuery()
//   3. Optionally generate TTS audio of the response
//   4. Return { text, transcribedText, response, audioBase64?, sources }
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  const publicMode = !ctx

  let formData: FormData
  try {
    formData = await req.formData()
  } catch {
    return errorResponse("Expected multipart/form-data", 400)
  }

  const audioFile = formData.get("audio")
  if (!(audioFile instanceof File)) {
    return errorResponse("Missing 'audio' field", 422)
  }
  if (audioFile.size === 0) {
    return errorResponse("Audio file is empty", 422)
  }
  if (audioFile.size > 25 * 1024 * 1024) {
    return errorResponse("Audio file too large (max 25MB)", 413)
  }

  const mimeType = (formData.get("mimeType") as string) || audioFile.type || "audio/webm"
  const includeTTS = formData.get("includeTTS") !== "false"
  const language = (formData.get("language") as string) || "en"
  const chatbotId = formData.get("chatbotId") as string
  const sessionId = formData.get("sessionId") as string

  // Read audio buffer
  const arrayBuf = await audioFile.arrayBuffer()
  const audioBuffer = Buffer.from(arrayBuf)

  // ─── Step 1: Transcribe audio ──────────────────────────────────────────────
  const asrResult = await transcribeAudio(audioBuffer, mimeType)
  if (!asrResult.text || asrResult.error) {
    return json({
      error: "Could not transcribe audio. Please try again or type your message.",
      asrError: asrResult.error,
      transcribedText: "",
    }, 422)
  }

  const transcribedText = asrResult.text

  // ─── Step 2: Run RAG on transcribed text ─────────────────────────────────
  let ragResult: any = null

  if (publicMode && chatbotId) {
    const chatbot = await db.chatbot.findUnique({
      where: { id: chatbotId },
      include: { tenant: { select: { id: true, name: true, businessType: true, planTier: true, status: true } } },
    })
    if (!chatbot || !chatbot.isActive) {
      return json({ transcribedText, response: "Chatbot not available", error: "Chatbot not found" }, 404)
    }
    const { getPlanConfig } = await import("@/lib/api-helpers")
    const plan = getPlanConfig(chatbot.tenant.planTier)
    ragResult = await ragQuery({
      chatbot,
      tenantId: chatbot.tenant.id,
      message: transcribedText,
      plan,
      businessName: chatbot.tenant.name,
      businessType: chatbot.tenant.businessType,
      channel: "widget",
    })
  } else if (ctx) {
    const { getPlanConfig } = await import("@/lib/api-helpers")
    const plan = getPlanConfig(ctx.tenant.planTier)
    const chatbot = chatbotId
      ? await db.chatbot.findFirst({ where: { id: chatbotId, tenantId: ctx.tenant.id } })
      : await db.chatbot.findFirst({ where: { tenantId: ctx.tenant.id }, orderBy: { createdAt: "asc" } })
    if (!chatbot) {
      return json({ transcribedText, response: "No chatbot configured", error: "No chatbot" }, 400)
    }
    ragResult = await ragQuery({
      chatbot,
      tenantId: ctx.tenant.id,
      message: transcribedText,
      plan,
      businessName: ctx.tenant.name,
      businessType: ctx.tenant.businessType,
      channel: "widget",
    })
  }

  if (!ragResult) {
    return json({ transcribedText, response: "I couldn't process that.", error: "RAG failed" }, 500)
  }

  // ─── Step 3: Optionally generate TTS audio ────────────────────────────────
  let audioBase64: string | undefined
  if (includeTTS && ragResult.response) {
    const ttsResult = await synthesizeSpeech(ragResult.response, language)
    if (ttsResult.audioBase64 && !ttsResult.error) {
      audioBase64 = ttsResult.audioBase64
    }
  }

  return json({
    transcribedText,
    response: ragResult.response,
    sources: ragResult.sources || [],
    confidence: ragResult.confidence || 0,
    audioBase64,
    audioMimeType: audioBase64 ? "audio/mpeg" : undefined,
    sessionId: sessionId || crypto.randomUUID(),
    asrLanguage: asrResult.language,
    modelUsed: ragResult.modelUsed,
  })
}
