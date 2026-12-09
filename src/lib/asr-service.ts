// ASR (Automatic Speech Recognition) service — wraps Z.AI SDK's audio.asr.create
// to transcribe voice recordings into text. Phase 5 of the enterprise chatbot.
//
// Supports: audio/webm, audio/mp4, audio/wav, audio/ogg, audio/mpeg
// Returns: { text, language?, duration? }

import ZAI from "z-ai-web-dev-sdk"

let zaiInstance: Awaited<ReturnType<typeof ZAI.create>> | null = null

async function getZai() {
  if (!zaiInstance) zaiInstance = await ZAI.create()
  return zaiInstance
}

export interface ASRResult {
  text: string
  language?: string
  duration?: number
  error?: string
}

/**
 * Transcribe an audio buffer using Z.AI ASR.
 * @param audioBuffer — raw audio bytes (webm, mp4, wav, ogg, or mpeg)
 * @param mimeType — the MIME type of the audio (e.g. "audio/webm")
 * @returns transcribed text
 */
export async function transcribeAudio(audioBuffer: Buffer, mimeType: string = "audio/webm"): Promise<ASRResult> {
  try {
    const zai = await getZai()
    const base64 = audioBuffer.toString("base64")
    // Z.AI ASR expects file_base64 as a data URL
    const dataUrl = `data:${mimeType};base64,${base64}`

    const result = await zai.audio.asr.create({
      file: dataUrl,
      model: undefined, // use default model
    } as any)

    // The SDK returns the text in result.text
    const text = (result as any)?.text || (result as any)?.transcription || ""
    if (!text) {
      return { text: "", error: "ASR returned empty text" }
    }

    return {
      text: text.trim(),
      language: (result as any)?.language,
      duration: (result as any)?.duration,
    }
  } catch (err: any) {
    console.error("[asr-service] transcription failed:", err?.message)
    return { text: "", error: err?.message || "ASR failed" }
  }
}

/**
 * Check if ASR is available (Z.AI SDK initialized).
 */
export async function asrAvailable(): Promise<boolean> {
  try {
    await getZai()
    return true
  } catch {
    return false
  }
}
