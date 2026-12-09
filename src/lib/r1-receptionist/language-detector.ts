// src/lib/r1-receptionist/language-detector.ts
//
// R1 Receptionist — Phase 6: Language Detection.
//
// Detects Hindi (Devanagari), Hinglish (Roman Hindi keywords), Tamil, Telugu,
// and defaults to English. The detected language is used to instruct the LLM
// to respond in the same language.

export function detectLanguage(message: string): "en" | "hi" | "hinglish" | "ta" | "te" | "kn" | "ml" | "bn" | "mr" | "gu" | "pa" | "or" | "as" | "ur" {
  const trimmed = message.trim()
  if (!trimmed) return "en"

  // Devanagari range: U+0900 to U+097F
  const devanagariCount = (trimmed.match(/[\u0900-\u097F]/g) || []).length
  if (devanagariCount > trimmed.length * 0.3) return "hi"

  // Tamil range: U+0B80 to U+0BFF
  const tamilCount = (trimmed.match(/[\u0B80-\u0BFF]/g) || []).length
  if (tamilCount > trimmed.length * 0.3) return "ta"

  // Telugu range: U+0C00 to U+0C7F
  const teluguCount = (trimmed.match(/[\u0C00-\u0C7F]/g) || []).length
  if (teluguCount > trimmed.length * 0.3) return "te"

  // Hinglish detection — Roman script with Hindi keywords
  const hinglishKeywords = [
    "kya", "hai", "kaise", "mera", "tum", "main", "hoon", "karna", "chahiye",
    "kitna", "kitne", "kaa", "ki", "ke", "ko", "se", "me", "par", "aur", "ya",
    "haan", "nahi", "na", "bhai", "yaar", "accha", "thik", "theek", "kaisa",
  ]
  const words = trimmed.toLowerCase().split(/\s+/)
  const hinglishMatches = words.filter((w) =>
    hinglishKeywords.some((k) => w === k || w.startsWith(k)),
  ).length
  if (hinglishMatches >= 1 && words.length > 0) return "hinglish"

  return "en"
}

export function getResponseLanguage(detected: string, preferredLanguage: string | null | undefined): string {
  if (!preferredLanguage || preferredLanguage === "auto") return detected
  return preferredLanguage
}

export function getLanguageSystemPromptSuffix(language: string): string {
  switch (language) {
    case "hinglish":
      return "Respond in Hinglish (Hindi + English code-mix). Use Roman script. Use Hindi words for common terms (kya, hai, kaise, etc.) and English for product names."
    case "hi":
      return "देवनागरी लिपि में उत्तर दें (Respond in Hindi using Devanagari script)."
    case "ta":
      return "Respond in Tamil."
    case "te":
      return "Respond in Telugu."
    default:
      return "Respond in English."
  }
}
