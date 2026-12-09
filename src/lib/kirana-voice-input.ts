// ─────────────────────────────────────────────────────────────────────────────
// Kirana vertical — Voice input transcription [STUB — Phase 2/3 roadmap]
// ─────────────────────────────────────────────────────────────────────────────
// TODO: Implement voice transcription for the AI ordering flow. Customers will
// be able to send voice notes via WhatsApp (or tap a mic icon in the web chat)
// and have them transcribed + fed into processAiOrder().
//
// Implementation plan (Phase 2):
//   1. Use the Z.AI ASR endpoint (whisper-class model) via the z-ai-web-dev-sdk.
//   2. Accept audio as a base64-encoded buffer or a URL.
//   3. Detect language (Hindi, English, Tamil, etc.) and transcribe.
//   4. Optionally translate non-English transcripts to English for the LLM
//      (with the original transcript preserved for display).
//
// Until the Z.AI ASR endpoint is available in the SDK, this module returns a
// stub result so callers can build the UI without waiting.

export interface TranscribeVoiceResult {
  status: "stub"
  message: string
  audioSizeBytes: number
  detectedLanguage?: string
  transcript: string                 // empty for the stub
  roadmap: string
}

/**
 * STUB — transcribeVoice is planned for Phase 2 of the kirana vertical.
 *
 * Once implemented, this should accept an audio buffer (any common format:
 * .mp3, .m4a, .ogg, .wav) and return the transcribed text in the detected
 * language.
 *
 * For now, returns a stub indicating the feature is coming + the audio size
 * so the UI can show "X KB received — transcription coming in Phase 2".
 */
export async function transcribeVoice(
  audioBuffer: Buffer,
  options: { preferredLanguage?: string; mime?: string } = {}
): Promise<TranscribeVoiceResult> {
  return {
    status: "stub",
    message:
      "Voice transcription is planned for Phase 2 of the kirana vertical. Once implemented, customers will be able to send voice notes via WhatsApp (or tap a mic icon in the web chat) and have them transcribed + fed into the AI ordering flow.",
    audioSizeBytes: audioBuffer?.length ?? 0,
    detectedLanguage: options.preferredLanguage,
    transcript: "",
    roadmap:
      "Phase 2 tasks: (1) wire up Z.AI ASR endpoint (whisper-class model), (2) accept mp3/m4a/ogg/wav, (3) detect language, (4) optional English translation for the LLM.",
  }
}
