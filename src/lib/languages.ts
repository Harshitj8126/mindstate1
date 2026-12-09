// Indian language configuration — 14 languages supported.
// The LLM (z-ai-web-dev-sdk) is natively multilingual; we configure:
// 1. Language detection rules for the system prompt
// 2. Widget UI strings per language
// 3. Language display names and scripts

export interface LanguageConfig {
  code: string                     // ISO 639-1 code
  name: string                     // English name
  nativeName: string               // native script name
  script: string                   // writing system
  rtl: boolean                     // right-to-left?
  welcomeExample: string           // example welcome in this language
  uiStrings: {
    placeholder: string
    online: string
    poweredBy: string
    popupGreeting: string
    closeLabel: string
  }
}

export const LANGUAGES: Record<string, LanguageConfig> = {
  en: {
    code: "en", name: "English", nativeName: "English", script: "Latin", rtl: false,
    welcomeExample: "Hello! How can I help you today?",
    uiStrings: {
      placeholder: "Type your message...",
      online: "Online · replies instantly",
      poweredBy: "Powered by AI",
      popupGreeting: "Hi, I am {name}! How can I help you today?",
      closeLabel: "Close",
    },
  },
  hi: {
    code: "hi", name: "Hindi", nativeName: "हिन्दी", script: "Devanagari", rtl: false,
    welcomeExample: "नमस्ते! मैं आपकी कैसे मदद कर सकता हूँ?",
    uiStrings: {
      placeholder: "अपना संदेश यहाँ लिखें...",
      online: "ऑनलाइन · तुरंत जवाब",
      poweredBy: "एआई द्वारा संचालित",
      popupGreeting: "नमस्ते, मैं {name} हूँ! आज मैं आपकी कैसे मदद कर सकता हूँ?",
      closeLabel: "बंद करें",
    },
  },
  bn: {
    code: "bn", name: "Bengali", nativeName: "বাংলা", script: "Bengali", rtl: false,
    welcomeExample: "নমস্কার! আমি কিভাবে আপনাকে সাহায্য করতে পারি?",
    uiStrings: {
      placeholder: "আপনার বার্তা লিখুন...",
      online: "অনলাইন · তাৎক্ষণিক উত্তর",
      poweredBy: "এআই দ্বারা চালিত",
      popupGreeting: "নমস্কার, আমি {name}! আজ আমি কিভাবে আপনাকে সাহায্য করতে পারি?",
      closeLabel: "বন্ধ করুন",
    },
  },
  te: {
    code: "te", name: "Telugu", nativeName: "తెలుగు", script: "Telugu", rtl: false,
    welcomeExample: "నమస్కారం! నేను మీకు ఎలా సహాయం చేయగలను?",
    uiStrings: {
      placeholder: "మీ సందేశం ఇక్కడ టైప్ చేయండి...",
      online: "ఆన్‌లైన్ · తక్షణ సమాధానం",
      poweredBy: "AI ద్వారా నడిచేది",
      popupGreeting: "నమస్కారం, నేను {name}! నేను మీకు ఎలా సహాయం చేయగలను?",
      closeLabel: "మూసివేయి",
    },
  },
  mr: {
    code: "mr", name: "Marathi", nativeName: "मराठी", script: "Devanagari", rtl: false,
    welcomeExample: "नमस्कार! मी तुमची कशी मदत करू शकतो?",
    uiStrings: {
      placeholder: "तुमचा संदेश येथे लिहा...",
      online: "ऑनलाइन · त्वरित उत्तर",
      poweredBy: "एआयद्वारे चालवलेले",
      popupGreeting: "नमस्कार, मी {name}! आज मी तुमची कशी मदत करू शकतो?",
      closeLabel: "बंद करा",
    },
  },
  ta: {
    code: "ta", name: "Tamil", nativeName: "தமிழ்", script: "Tamil", rtl: false,
    welcomeExample: "வணக்கம்! நான் உங்களுக்கு எப்படி உதவ முடியும்?",
    uiStrings: {
      placeholder: "உங்கள் செய்தியை இங்கே தட்டச்சு செய்யவும்...",
      online: "ஆன்லைன் · உடனடி பதில்",
      poweredBy: "AI மூலம் இயங்குகிறது",
      popupGreeting: "வணக்கம், நான் {name}! இன்று நான் உங்களுக்கு எப்படி உதவ முடியும்?",
      closeLabel: "மூடு",
    },
  },
  gu: {
    code: "gu", name: "Gujarati", nativeName: "ગુજરાતી", script: "Gujarati", rtl: false,
    welcomeExample: "નમસ્તે! હું તમારી કેવી રીતે મદદ કરી શકું?",
    uiStrings: {
      placeholder: "તમારો સંદેશ અહીં લખો...",
      online: "ઑનલાઇન · ત્વરિત જવાબ",
      poweredBy: "AI દ્વારા ચલાવવામાં આવે છે",
      popupGreeting: "નમસ્તે, હું {name} છું! આજે હું તમારી કેવી રીતે મદદ કરી શકું?",
      closeLabel: "બંધ કરો",
    },
  },
  ur: {
    code: "ur", name: "Urdu", nativeName: "اُردُو", script: "Arabic", rtl: true,
    welcomeExample: "السلام علیکم! میں آپ کی کیسے مدد کر سکتا ہوں؟",
    uiStrings: {
      placeholder: "اپنا پیغام یہاں لکھیں...",
      online: "آن لائن · فوری جواب",
      poweredBy: "AI کے ذریعے چلایا گیا",
      popupGreeting: "السلام علیکم، میں {name} ہوں! آج میں آپ کی کیسے مدد کر سکتا ہوں؟",
      closeLabel: "بند کریں",
    },
  },
  kn: {
    code: "kn", name: "Kannada", nativeName: "ಕನ್ನಡ", script: "Kannada", rtl: false,
    welcomeExample: "ನಮಸ್ಕಾರ! ನಾನು ನಿಮಗೆ ಹೇಗೆ ಸಹಾಯ ಮಾಡಬಲ್ಲೆ?",
    uiStrings: {
      placeholder: "ನಿಮ್ಮ ಸಂದೇಶವನ್ನು ಇಲ್ಲಿ ಟೈಪ್ ಮಾಡಿ...",
      online: "ಆನ್‌ಲೈನ್ · ತ್ವರಿತ ಉತ್ತರ",
      poweredBy: "AI ನಿಂದ ನಡೆಸಲ್ಪಡುತ್ತಿದೆ",
      popupGreeting: "ನಮಸ್ಕಾರ, ನಾನು {name}! ಇಂದು ನಾನು ನಿಮಗೆ ಹೇಗೆ ಸಹಾಯ ಮಾಡಬಲ್ಲೆ?",
      closeLabel: "ಮುಚ್ಚಿ",
    },
  },
  or: {
    code: "or", name: "Odia", nativeName: "ଓଡ଼ିଆ", script: "Oriya", rtl: false,
    welcomeExample: "ନମସ୍କାର! ମୁଁ ଆପଣଙ୍କୁ କିପରି ସାହାଯ୍ୟ କରିପାରିବି?",
    uiStrings: {
      placeholder: "ଆପଣଙ୍କ ସନ୍ଦେଶ ଏଠାରେ ଲେଖନ୍ତୁ...",
      online: "ଅନଲାଇନ୍ · ତୁରନ୍ତ ଉତ୍ତର",
      poweredBy: "AI ଦ୍ୱାରା ଚାଳିତ",
      popupGreeting: "ନମସ୍କାର, ମୁଁ {name}! ଆଜି ମୁଁ ଆପଣଙ୍କୁ କିପରି ସାହାଯ୍ୟ କରିପାରିବି?",
      closeLabel: "ବନ୍ଦ କରନ୍ତୁ",
    },
  },
  pa: {
    code: "pa", name: "Punjabi", nativeName: "ਪੰਜਾਬੀ", script: "Gurmukhi", rtl: false,
    welcomeExample: "ਸਤਿ ਸ੍ਰੀ ਅਕਾਲ! ਮੈਂ ਤੁਹਾਡੀ ਕਿਵੇਂ ਮਦਦ ਕਰ ਸਕਦਾ ਹਾਂ?",
    uiStrings: {
      placeholder: "ਆਪਣਾ ਸੁਨੇਹਾ ਇੱਥੇ ਲਿਖੋ...",
      online: "ਆਨਲਾਈਨ · ਤੁਰੰਤ ਜਵਾਬ",
      poweredBy: "AI ਦੁਆਰਾ ਚਲਾਇਆ ਗਿਆ",
      popupGreeting: "ਸਤਿ ਸ੍ਰੀ ਅਕਾਲ, ਮੈਂ {name} ਹਾਂ! ਅੱਜ ਮੈਂ ਤੁਹਾਡੀ ਕਿਵੇਂ ਮਦਦ ਕਰ ਸਕਦਾ ਹਾਂ?",
      closeLabel: "ਬੰਦ ਕਰੋ",
    },
  },
  ml: {
    code: "ml", name: "Malayalam", nativeName: "മലയാളം", script: "Malayalam", rtl: false,
    welcomeExample: "നമസ്കാരം! ഞാൻ എങ്ങനെ സഹായിക്കാം?",
    uiStrings: {
      placeholder: "നിങ്ങളുടെ സന്ദേശം ഇവിടെ ടൈപ്പ് ചെയ്യുക...",
      online: "ഓൺലൈൻ · തൽക്ഷണ മറുപടി",
      poweredBy: "AI ഉപയോഗിച്ച് പ്രവർത്തിക്കുന്നു",
      popupGreeting: "നമസ്കാരം, ഞാൻ {name} ആണ്! ഇന്ന് ഞാൻ എങ്ങനെ സഹായിക്കാം?",
      closeLabel: "അടയ്ക്കുക",
    },
  },
  as: {
    code: "as", name: "Assamese", nativeName: "অসমীয়া", script: "Assamese", rtl: false,
    welcomeExample: "নমস্কাৰ! মই আপোনাক কেনেকৈ সহায় কৰিব পাৰো?",
    uiStrings: {
      placeholder: "আপোনাৰ বাৰ্তা ইয়াত লিখক...",
      online: "অনলাইন · তাৎক্ষণিক উত্তৰ",
      poweredBy: "AI দ্বাৰা পৰিচালিত",
      popupGreeting: "নমস্কাৰ, মই {name}! আজি মই আপোনাক কেনেকৈ সহায় কৰিব পাৰো?",
      closeLabel: "বন্ধ কৰক",
    },
  },
  bho: {
    code: "bho", name: "Bhojpuri", nativeName: "भोजपुरी", script: "Devanagari", rtl: false,
    welcomeExample: "नमस्कार! हम आपके कइसे मदद कर सकेनी?",
    uiStrings: {
      placeholder: "अपने संदेश यहाँ लिखीं...",
      online: "ऑनलाइन · तुरंत जवाब",
      poweredBy: "एआई द्वारा संचालित",
      popupGreeting: "नमस्कार, हम {name} बानी! आज हम आपके कइसे मदद कर सकेनी?",
      closeLabel: "बंद करीं",
    },
  },
}

export const LANGUAGE_LIST = Object.values(LANGUAGES)

// Detect language from text (basic heuristic based on Unicode script ranges)
export function detectLanguage(text: string): string {
  if (/[\u0900-\u097F]/.test(text)) return "hi" // Devanagari (Hindi/Marathi/Bhojpuri)
  if (/[\u0980-\u09FF]/.test(text)) return "bn" // Bengali/Assamese
  if (/[\u0C00-\u0C7F]/.test(text)) return "te" // Telugu
  if (/[\u0B80-\u0BFF]/.test(text)) return "ta" // Tamil
  if (/[\u0A80-\u0AFF]/.test(text)) return "gu" // Gujarati
  if (/[\u0600-\u06FF]/.test(text)) return "ur" // Arabic/Urdu
  if (/[\u0C80-\u0CFF]/.test(text)) return "kn" // Kannada
  if (/[\u0B00-\u0B7F]/.test(text)) return "or" // Oriya
  if (/[\u0A00-\u0A7F]/.test(text)) return "pa" // Gurmukhi/Punjabi
  if (/[\u0D00-\u0D7F]/.test(text)) return "ml" // Malayalam
  return "en" // Default to English
}

// Get language name for display
export function getLanguageName(code: string): string {
  return LANGUAGES[code]?.name || "English"
}

// Get native name for display
export function getNativeName(code: string): string {
  return LANGUAGES[code]?.nativeName || "English"
}
