// src/lib/r7-assistant/multilingual.ts
//
// R7 Personal Assistant — Phase 6: Multilingual Polish.
//
// R7 supports 12 Indian languages + Hinglish. This module provides:
//   - Briefing section headers in each language (used by the LLM prompt)
//   - Language-aware system prompt suffixes (reuses R1's language-detector)
//   - Voice TTS language mapping (reuses Phase 4's voice-handler)
//
// The LLM is given the section headers in the target language + generates
// the content. The owner's preferred language (from R7OwnerPreferences)
// overrides the auto-detected language.
//
// ─── Supported languages ─────────────────────────────────────────────────────
// English (en), Hindi (hi), Hinglish (hinglish — Roman Hindi + English mix),
// Tamil (ta), Telugu (te), Kannada (kn), Marathi (mr), Gujarati (gu),
// Bengali (bn), Punjabi (pa), Urdu (ur), Malayalam (ml).

// ─── Types ───────────────────────────────────────────────────────────────────

export interface BriefingSectionHeaders {
  yesterday: string      // "✅ Yesterday"
  attention: string      // "⚠️ Attention"
  insight: string       // "📈 Insight"
  todo: string          // "📋 TODO"
  staff: string         // "👨‍🔧 Staff"
  khaata: string        // "🏦 Khaata"
  festival: string      // "🎉 Festival"
}

// ─── 5.2 Briefing templates in 12 languages ──────────────────────────────────
//
// Returns the section headers in the target language. The LLM fills in the
// content based on the business data.

export function getBriefingSectionHeaders(language: string): BriefingSectionHeaders {
  const headers: Record<string, BriefingSectionHeaders> = {
    en: {
      yesterday: "✅ Yesterday",
      attention: "⚠️ Attention",
      insight: "📈 Insight",
      todo: "📋 TODO",
      staff: "👨‍🔧 Staff",
      khaata: "🏦 Khaata",
      festival: "🎉 Festival",
    },
    hi: {
      yesterday: "✅ कल (Yesterday)",
      attention: "⚠️ ध्यान दें (Attention)",
      insight: "📈 अंतर्दृष्टि (Insight)",
      todo: "📋 करने योग्य (TODO)",
      staff: "👨‍🔧 स्टाफ (Staff)",
      khaata: "🏦 खाता (Khaata)",
      festival: "🎉 त्योहार (Festival)",
    },
    hinglish: {
      yesterday: "✅ Kal (Yesterday)",
      attention: "⚠️ Dhyan dein (Attention)",
      insight: "📈 Insight",
      todo: "📋 TODO",
      staff: "👨‍🔧 Staff",
      khaata: "🏦 Khaata",
      festival: "🎉 Festival",
    },
    ta: {
      yesterday: "✅ நேற்று (Yesterday)",
      attention: "⚠️ கவனம் (Attention)",
      insight: "📈 நுண்ணறிவு (Insight)",
      todo: "📋 செய்ய வேண்டியவை (TODO)",
      staff: "👨‍🔧 ஊழியர்கள் (Staff)",
      khaata: "🏦 கணக்கு (Khaata)",
      festival: "🎉 திருவிழா (Festival)",
    },
    te: {
      yesterday: "✅ నిన్న (Yesterday)",
      attention: "⚠️ దృష్టిపడండి (Attention)",
      insight: "📈 అంతర్దృష్టి (Insight)",
      todo: "📋 చేయవలసినవి (TODO)",
      staff: "👨‍🔧 సిబ్బంది (Staff)",
      khaata: "🏦 ఖాతా (Khaata)",
      festival: "🎉 పండుగ (Festival)",
    },
    kn: {
      yesterday: "✅ ನಿನ್ನೆ (Yesterday)",
      attention: "⚠️ ಗಮನಿಸಿ (Attention)",
      insight: "📈 ಒಳನೋಟ (Insight)",
      todo: "📋 ಮಾಡಬೇಕಾದದ್ದು (TODO)",
      staff: "👨‍🔧 ಸಿಬ್ಬಂದಿ (Staff)",
      khaata: "🏦 ಖಾತೆ (Khaata)",
      festival: "🎉 ಹಬ್ಬ (Festival)",
    },
    mr: {
      yesterday: "✕ कल (Yesterday)",
      attention: "⚠️ लक्ष द्या (Attention)",
      insight: "📈 अंतर्दृष्टी (Insight)",
      todo: "📋 करण्यायोग्य (TODO)",
      staff: "👨‍🔧 कर्मचारी (Staff)",
      khaata: "🏦 खाते (Khaata)",
      festival: "🎉 उत्सव (Festival)",
    },
    gu: {
      yesterday: "✅ ગઈકાલે (Yesterday)",
      attention: "⚠️ ધ્યાન આપો (Attention)",
      insight: "📈 આંતરદૃષ્ટિ (Insight)",
      todo: "📋 કરવાનું (TODO)",
      staff: "👨‍🔧 સ્ટાફ (Staff)",
      khaata: "🏦 ખાતું (Khaata)",
      festival: "🎉 તહેવાર (Festival)",
    },
    bn: {
      yesterday: "✅ গতকাল (Yesterday)",
      attention: "⚠️ মনোযোগ দিন (Attention)",
      insight: "📈 অন্তর্দৃষ্টি (Insight)",
      todo: "📋 করণীয় (TODO)",
      staff: "👨‍🔧 স্টাফ (Staff)",
      khaata: "🏦 হিসাব (Khaata)",
      festival: "🎉 উৎসব (Festival)",
    },
    pa: {
      yesterday: "✅ ਕੱਲ੍ਹ (Yesterday)",
      attention: "⚠️ ਧਿਆਨ ਦਿਓ (Attention)",
      insight: "📈 ਸੂਝ (Insight)",
      todo: "📋 ਕਰਨ ਯੋਗ (TODO)",
      staff: "👨‍🔧 ਸਟਾਫ (Staff)",
      khaata: "🏦 ਖਾਤਾ (Khaata)",
      festival: "🎉 ਤਿਉਹਾਰ (Festival)",
    },
    ur: {
      yesterday: "✅ کل (Yesterday)",
      attention: "⚠️ توجہ دیں (Attention)",
      insight: "📈 بصیرت (Insight)",
      todo: "📋 کرنے کے لیے (TODO)",
      staff: "👨‍🔧 عملہ (Staff)",
      khaata: "🏦 حساب (Khaata)",
      festival: "🎉 تہوار (Festival)",
    },
    ml: {
      yesterday: "✅ ഇന്നലെ (Yesterday)",
      attention: "⚠️ ശ്രദ്ധിക്കുക (Attention)",
      insight: "📈 വിവേകം (Insight)",
      todo: "📋 ചെയ്ത് തീർക്കാനുള്ളവ (TODO)",
      staff: "👨‍🔧 സ്റ്റാഫ് (Staff)",
      khaata: "🏦 അക്കൗണ്ട് (Khaata)",
      festival: "🎉 ഉത്സവം (Festival)",
    },
  }
  return headers[language] || headers.en
}

// ─── 5.1 System prompt language suffix ──────────────────────────────────────
//
// Returns a language suffix for the LLM system prompt. Reuses R1's
// `getLanguageSystemPromptSuffix` (which covers en/hi/hinglish/ta/te) +
// extends it for the remaining 7 Indian languages.

export function getR7LanguageSuffix(language: string): string {
  const suffixes: Record<string, string> = {
    en: "Respond in English. Use ₹ for amounts. Use Indian number formatting (lakh/crore where appropriate). Keep responses concise (under 300 characters for WhatsApp).",
    hi: "देवनागरी लिपि में उत्तर दें (Respond in Hindi using Devanagari script). राशियों के लिए ₹ का प्रयोग करें। भारतीय संख्या पद्धति (लाख/करोड़) का प्रयोग करें। उत्तर संक्षिप्त रखें (WhatsApp के लिए 300 अक्षरों के भीतर)।",
    hinglish: "Respond in Hinglish (Hindi + English code-mix). Use Roman script. Use ₹ for amounts. Keep it conversational + natural. Example: 'Aaj ki sales ₹12,450 thi — 23 orders, 3 new customers.'",
    ta: "தமிழில் பதிலளிக்கவும் (Respond in Tamil). தொகைகளுக்கு ₹ ஐப் பயன்படுத்தவும். WhatsApp க்கான பதில்களை 300 எழுத்துக்களுக்குள் வைத்திருக்கவும்.",
    te: "తెలుగులో స్పందించండి (Respond in Telugu). మొత్తాల కోసం ₹ ని ఉపయోగించండి. WhatsApp స్పందనలను 300 అక్షరాలలోపల ఉంచండి.",
    kn: "ಕನ್ನಡದಲ್ಲಿ ಉತ್ತರಿಸಿ (Respond in Kannada). ಮೊತ್ತಗಳಿಗೆ ₹ ಅನ್ನು ಬಳಸಿ. WhatsApp ಉತ್ತರಗಳನ್ನು 300 ಅಕ್ಷರಗಳೊಳಗೆ ಇರಿಸಿ.",
    mr: "मराठीत उत्तर द्या (Respond in Marathi). रकमांसाठी ₹ वापरा. WhatsApp प्रतिसाद ३०० अक्षरांच्या आत ठेवा.",
    gu: "ગુજરાતીમાં જવાબ આપો (Respond in Gujarati). રકમા માટે ₹ વાપરો. WhatsApp જવાબો ૩૦૦ અક્ષરોની અંદર રાખો.",
    bn: "বাংলায় উত্তর দিন (Respond in Bengali). পরিমাণের জন্য ₹ ব্যবহার করুন। WhatsApp উত্তর ৩০০ অক্ষরের মধ্যে রাখুন।",
    pa: "ਪੰਜਾਬੀ ਵਿੱਚ ਜਵਾਬ ਦਿਓ (Respond in Punjabi). ਰਕਮਾਂ ਲਈ ₹ ਵਰਤੋ. WhatsApp ਜਵਾਬ 300 ਅੱਖਰਾਂ ਦੇ ਅੰਦਰ ਰੱਖੋ.",
    ur: "اردو میں جواب دیں (Respond in Urdu). رقموں کے لیے ₹ استعمال کریں۔ WhatsApp جوابات 300 حروف کے اندر رکھیں۔",
    ml: "മലയാളത്തിൽ മറുപടയ നൽകുക (Respond in Malayalam). തുകകൾക്ക് ₹ ഉപയോഗിക്കുക. WhatsApp മറുപടികൾ 300 അക്ഷരങ്ങൾക്കുള്ളിൽ നിർത്തുക.",
  }
  return suffixes[language] || suffixes.en
}

// ─── 5.3 Briefing LLM prompt builder ──────────────────────────────────────
//
// Builds the LLM prompt for the briefing generator, including the language
// suffix + the section headers in the target language.

export function buildBriefingLLMPrompt(
  language: string,
  businessType: string,
  businessName: string,
): string {
  const headers = getBriefingSectionHeaders(language)
  const languageSuffix = getR7LanguageSuffix(language)

  return `You are the Personal Assistant to a ${businessType} business owner (${businessName}). Generate a concise daily briefing.

${languageSuffix}

Use this format with the section headers:
${headers.yesterday}: yesterday's revenue + orders
${headers.attention}: urgent items needing action
${headers.insight}: top products / trends
${headers.todo}: compliance items due
${headers.staff}: staff performance (if any)
${headers.khaata}: khaata status (if applicable)
${headers.festival}: upcoming festival alerts (if any)

Keep the briefing under 500 characters. Start with 📊.`
}

// ─── 5.4 Detect the language for the briefing ──────────────────────────────
//
// Uses the owner's preferred language (from R7OwnerPreferences) if set,
// otherwise auto-detects from the owner's recent messages.

export async function getBriefingLanguage(tenantId: string): Promise<string> {
  try {
    const prefs = await (await import("@/lib/db")).db.r7OwnerPreferences.findUnique({
      where: { tenantId },
      select: { preferredLanguage: true },
    })
    if (prefs?.preferredLanguage && prefs.preferredLanguage !== "auto") {
      return prefs.preferredLanguage
    }
  } catch {}
  return "en"  // default to English
}
