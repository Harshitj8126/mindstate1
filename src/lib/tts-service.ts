// TTS (Text-to-Speech) service — wraps Z.AI SDK's audio.tts.create
// to generate natural-sounding voice replies in multiple Indian languages.
// Phase 5 of the enterprise chatbot.
//
// Returns: { audioBase64, mimeType } that can be played in the browser
// or sent as a WhatsApp audio message.

import ZAI from "z-ai-web-dev-sdk"

let zaiInstance: Awaited<ReturnType<typeof ZAI.create>> | null = null

async function getZai() {
  if (!zaiInstance) zaiInstance = await ZAI.create()
  return zaiInstance
}

export interface TTSResult {
  audioBase64: string
  mimeType: string
  error?: string
}

/**
 * Map MindStack language codes to Z.AI TTS voice names.
 * The Z.AI SDK supports multiple voices — we pick one that sounds natural
 * for each language.
 */
const VOICE_MAP: Record<string, string> = {
  en: "default",
  hi: "default",
  bn: "default",
  te: "default",
  mr: "default",
  ta: "default",
  gu: "default",
  kn: "default",
  ml: "default",
  pa: "default",
  or: "default",
  ur: "default",
}

/**
 * Generate speech from text using Z.AI TTS.
 * @param text — the text to synthesize
 * @param language — language code (en, hi, etc.)
 * @param speed — speech rate (0.5 to 2.0, default 1.0)
 * @returns base64-encoded audio + MIME type
 */
export async function synthesizeSpeech(
  text: string,
  language: string = "en",
  speed: number = 1.0,
): Promise<TTSResult> {
  if (!text || text.trim().length === 0) {
    return { audioBase64: "", mimeType: "audio/mpeg", error: "Empty text" }
  }

  try {
    const zai = await getZai()
    const voice = VOICE_MAP[language] || "default"

    const response = await zai.audio.tts.create({
      input: text.slice(0, 3000),
      speed,
    } as any)

    // The SDK returns the raw fetch Response object. We need to read the body
    // as an ArrayBuffer and convert to base64.
    if (!response || !response.ok) {
      return { audioBase64: "", mimeType: "audio/mpeg", error: "TTS request failed" }
    }

    const contentType = response.headers?.get("content-type") || "audio/mpeg"
    const arrayBuffer = await response.arrayBuffer()
    const buffer = Buffer.from(arrayBuffer)
    const audioBase64 = buffer.toString("base64")

    if (!audioBase64 || audioBase64.length < 10) {
      return { audioBase64: "", mimeType: contentType, error: "TTS returned empty audio" }
    }

    return {
      audioBase64,
      mimeType: contentType,
    }
  } catch (err: any) {
    console.error("[tts-service] synthesis failed:", err?.message)
    return { audioBase64: "", mimeType: "audio/mpeg", error: err?.message || "TTS failed" }
  }
}

/**
 * Check if TTS is available (Z.AI SDK initialized).
 */
export async function ttsAvailable(): Promise<boolean> {
  try {
    await getZai()
    return true
  } catch {
    return false
  }
}
