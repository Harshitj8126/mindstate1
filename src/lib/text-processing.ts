// Enterprise-grade text processing — adapted from NVIDIA RAG Blueprint techniques.
// Implements: BM25 scoring, sentence-aware chunking, query expansion for Hindi/Hinglish.

// ─── Tokenization (Hindi + English + Hinglish aware) ──────────────────────────
const STOPWORDS = new Set([
  // English
  "a","an","the","and","or","but","is","are","was","were","be","been","being",
  "have","has","had","do","does","did","will","would","should","could","may",
  "might","must","shall","can","need","of","in","on","at","to","for","with",
  "by","from","up","about","into","through","during","before","after","above",
  "below","between","this","that","these","those","i","you","he","she","it",
  "we","they","them","their","what","which","who","whom","whose","when","where",
  "why","how","all","each","every","both","few","more","most","other","some",
  "such","no","nor","not","only","own","same","so","than","too","very","just",
  "price","cost","how","much","what","tell","about","please","give","me","get",
  // Hindi (Romanized)
  "hai","hai?","kya","ka","ki","ke","ko","me","se","aur","ya","toh","bhi","nahi",
  "ho","tha","thi","ne","par","ek","kuch","jab","tab","yeh","woh","mere","tera",
  "mera","meri","aap","tum","main","muje","mujhe","uska","uski","iska","iski",
  "kaisa","kaise","kitna","kitne","kaha","kab","kyun","kyu","matlab","yaani",
  // Hindi (Devanagari)
  "है","क्या","का","की","के","को","में","से","और","या","तो","भी","नहीं","था","थी","ने",
  "पर","एक","कुछ","जब","तब","यह","वह","मेरे","तेरा","मेरा","मेरी","आप","तुम","मैं",
])

export function tokenize(text: string): string[] {
  const cleaned = text
    .toLowerCase()
    // Keep letters, numbers, marks (for Devanagari conjuncts like ्ते), and whitespace
    .replace(/[^\p{L}\p{N}\p{M}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
  if (!cleaned) return []
  return cleaned.split(" ").filter((t) => t.length > 1 && !STOPWORDS.has(t))
}

// ─── Sentence-aware chunking (NVIDIA-style: respect sentence boundaries) ─────
export interface Chunk {
  index: number
  text: string
  terms: Record<string, number> // term frequency for BM25
}

/**
 * Chunk text with sentence-boundary awareness.
 * Target ~400-600 tokens (≈300-450 words) with 80-token overlap.
 * Falls back to word-based sliding window if no sentence boundaries found.
 */
export function chunkText(text: string, targetWords = 380, overlapWords = 60): string[] {
  const trimmed = text.trim()
  if (!trimmed) return []
  const words = trimmed.split(/\s+/).filter(Boolean)
  if (words.length === 0) return []
  if (words.length <= targetWords) return [trimmed]

  // Try sentence-based chunking first (better semantic coherence)
  const sentences = splitSentences(trimmed)
  if (sentences.length > 1) {
    return buildChunksFromSentences(sentences, targetWords, overlapWords)
  }

  // Fallback: word-based sliding window
  const chunks: string[] = []
  let i = 0
  while (i < words.length) {
    const end = Math.min(i + targetWords, words.length)
    chunks.push(words.slice(i, end).join(" "))
    if (end >= words.length) break
    i += targetWords - overlapWords
  }
  return chunks
}

function splitSentences(text: string): string[] {
  // Split on sentence boundaries: . ! ? । (Devanagari danda)  followed by space/newline
  const parts = text.split(/(?<=[.!?।])\s+/)
  return parts.map((s) => s.trim()).filter((s) => s.length > 0)
}

function buildChunksFromSentences(sentences: string[], targetWords: number, overlapWords: number): string[] {
  const chunks: string[] = []
  let currentWords: string[] = []
  let currentCount = 0
  let lastOverlapSentences: string[] = []

  for (const sentence of sentences) {
    const sentenceWords = sentence.split(/\s+/).filter(Boolean)
    const sentenceWordCount = sentenceWords.length

    if (currentCount + sentenceWordCount > targetWords && currentWords.length > 0) {
      // Flush current chunk
      chunks.push(currentWords.join(" "))

      // Build overlap from last few sentences (~overlapWords)
      const overlapSentences = lastOverlapSentences.slice(-Math.max(1, Math.ceil(overlapWords / 20)))
      const overlapWordsArr = overlapSentences.join(" ").split(/\s+/).filter(Boolean)
      const overlapSlice = overlapWordsArr.slice(Math.max(0, overlapWordsArr.length - overlapWords))

      currentWords = [...overlapSlice, ...sentenceWords]
      currentCount = currentWords.length
      lastOverlapSentences = [sentence]
    } else {
      currentWords.push(...sentenceWords)
      currentCount += sentenceWordCount
      lastOverlapSentences.push(sentence)
    }
  }

  if (currentWords.length > 0) {
    chunks.push(currentWords.join(" "))
  }

  return chunks
}

// ─── BM25 term frequency (better than raw TF for short queries) ──────────────
export function termFrequency(text: string): Record<string, number> {
  const tokens = tokenize(text)
  const tf: Record<string, number> = {}
  for (const t of tokens) tf[t] = (tf[t] || 0) + 1
  // BM25-style saturation: 1 + log(tf) — saturates the effect of repeated terms
  for (const k of Object.keys(tf)) tf[k] = 1 + Math.log(tf[k])
  return tf
}

// ─── BM25 scorer (NVIDIA-style sparse retrieval) ─────────────────────────────
export interface BM25Stats {
  docFreq: Record<string, number>      // how many docs contain each term
  docLengths: number[]                  // length of each doc
  avgDocLength: number
  numDocs: number
}

export function buildBM25Stats(documents: { terms: Record<string, number>; rawLength: number }[]): BM25Stats {
  const docFreq: Record<string, number> = {}
  const docLengths: number[] = []
  let totalLength = 0

  for (const doc of documents) {
    docLengths.push(doc.rawLength)
    totalLength += doc.rawLength
    for (const term of Object.keys(doc.terms)) {
      docFreq[term] = (docFreq[term] || 0) + 1
    }
  }

  return {
    docFreq,
    docLengths,
    avgDocLength: documents.length > 0 ? totalLength / documents.length : 1,
    numDocs: documents.length,
  }
}

/**
 * BM25 score (Okapi BM25 — industry standard sparse retrieval).
 * k1=1.5, b=0.75 (standard params from NVIDIA RAG / Elasticsearch defaults)
 */
export function bm25Score(
  queryTokens: string[],
  docTerms: Record<string, number>,
  docLength: number,
  stats: BM25Stats,
  k1 = 1.5,
  b = 0.75
): number {
  let score = 0
  const queryTermsSet = new Set(queryTokens)

  for (const term of queryTermsSet) {
    if (!docTerms[term]) continue
    const df = stats.docFreq[term] || 0
    if (df === 0) continue

    // IDF (Okapi variant — always positive)
    const idf = Math.log(1 + (stats.numDocs - df + 0.5) / (df + 0.5))
    const tf = docTerms[term]
    const tfComponent = (tf * (k1 + 1)) / (tf + k1 * (1 - b + b * (docLength / stats.avgDocLength)))
    score += idf * tfComponent
  }

  return score
}

// ─── IDF for cosine similarity (kept for hybrid fusion) ──────────────────────
export function buildIdf(chunkTerms: Record<string, number>[]): Record<string, number> {
  const df: Record<string, number> = {}
  const N = chunkTerms.length || 1
  for (const tf of chunkTerms) {
    for (const term of Object.keys(tf)) df[term] = (df[term] || 0) + 1
  }
  const idf: Record<string, number> = {}
  for (const term of Object.keys(df)) {
    idf[term] = Math.log((N + 1) / (df[term] + 1)) + 1
  }
  return idf
}

// ─── Cosine similarity (dense vector proxy) ──────────────────────────────────
export function cosineSimilarity(
  a: Record<string, number>,
  b: Record<string, number>,
  idf: Record<string, number> = {}
): number {
  let dot = 0
  let normA = 0
  let normB = 0
  const keys = new Set([...Object.keys(a), ...Object.keys(b)])
  for (const k of keys) {
    const wa = (a[k] || 0) * (idf[k] || 1)
    const wb = (b[k] || 0) * (idf[k] || 1)
    dot += wa * wb
    normA += wa * wa
    normB += wb * wb
  }
  if (normA === 0 || normB === 0) return 0
  return dot / (Math.sqrt(normA) * Math.sqrt(normB))
}

// ─── Reciprocal Rank Fusion (RRF) — NVIDIA hybrid search default ────────────
/**
 * Combines multiple ranked lists into one. Used to fuse BM25 (sparse) and
 * cosine similarity (dense proxy) rankings. k=60 is the standard RRF constant.
 */
export function reciprocalRankFusion(
  rankedLists: { id: string; score: number }[][],
  k = 60
): Map<string, number> {
  const fused = new Map<string, number>()
  for (const list of rankedLists) {
    list.forEach((item, rank) => {
      const contribution = 1 / (k + rank + 1)
      fused.set(item.id, (fused.get(item.id) || 0) + contribution)
    })
  }
  return fused
}

// ─── Query expansion (Hindi/Hinglish normalization + synonyms) ──────────────
/**
 * Expand the query with normalized forms and synonyms.
 * Critical for Hindi/Hinglish where users type the same word many ways.
 *
 * Maps cover three classes of equivalence:
 *  - cross-script (Roman ↔ Devanagari): "chawal" ↔ "चावल" ↔ "rice"
 *  - morphological ("kitna" → "kitne", "kaisa" → "kaise", "hai" → "is")
 *  - business-domain ("dam" → "price", "milega" → "available", "atta" → "flour")
 */
const SYNONYM_MAP: Record<string, string[]> = {
  // ── Price / cost queries (English + Hinglish + Devanagari) ──
  "price": ["cost", "rate", "kitna", "kitne", "dam", "mol", "lagat", "kimat", "kimt", "मूल्य", "दाम"],
  "cost": ["price", "rate", "kitna", "dam", "लागत"],
  "rate": ["price", "cost", "dam"],
  "kitna": ["price", "cost", "कितना", "kitne"],
  "kitne": ["price", "cost", "कितने", "kitna"],
  "kitni": ["price", "cost", "कितनी", "kitna"],
  "dam": ["price", "cost", "दाम"],
  "mol": ["price", "cost", "मोल"],
  "lagat": ["price", "cost", "लागत"],
  "kimat": ["price", "cost", "कीमत"],
  "qeemat": ["price", "cost", "कीमत"],
  "मूल्य": ["price", "cost", "दाम"],
  "दाम": ["price", "cost"],
  "कितना": ["kitna", "price", "कितने"],
  "कितने": ["kitne", "price", "कितना"],
  "कितनी": ["kitni", "price"],

  // ── Stock / availability ──
  "available": ["stock", "hai", "milega", "milegi", "milta", "milti", "uplabdh", "उपलब्ध", "स्टॉक"],
  "stock": ["available", "inventory", "स्टॉक", "uplabdh"],
  "inventory": ["stock", "स्टॉक"],
  "milega": ["available", "stock", "मिलेगा"],
  "milegi": ["available", "stock", "मिलेगी"],
  "milta": ["available", "stock", "मिलता"],
  "milti": ["available", "stock", "मिलती"],
  "uplabdh": ["available", "stock", "उपलब्ध"],
  "उपलब्ध": ["available", "stock"],
  "स्टॉक": ["stock", "available"],

  // ── Negation ──
  "नहीं": ["not", "no", "nahi"],
  "nahi": ["not", "no", "नहीं"],
  "nahin": ["not", "no", "नहीं"],

  // ── Greetings ──
  "namaste": ["hello", "hi", "नमस्ते", "नमस्कार"],
  "namaskar": ["hello", "hi", "नमस्कार", "नमस्ते"],
  "namaskaram": ["hello", "hi", "नमस्कार"],
  "नमस्ते": ["namaste", "hello", "hi"],
  "नमस्कार": ["namaskar", "hello", "hi"],
  "hello": ["hi", "namaste", "नमस्ते"],
  "hi": ["hello", "namaste"],

  // ── Business hours ──
  "khulta": ["open", "opens", "timing", "खुलता"],
  "khulta-hai": ["open", "opens", "timing", "खुलता है"],
  "band": ["close", "closes", "बंद"],
  "bandh": ["close", "closes", "बंद"],
  "timing": ["hours", "khulta", "samay", "समय"],
  "samay": ["time", "timing", "hours", "समय"],
  "समय": ["time", "timing", "hours"],
  "खुलता": ["open", "opens", "khulta"],
  "खुला": ["open", "opens", "khulta"],
  "बंद": ["close", "closes", "band"],
  "open": ["khulta", "खुलता", "opens"],
  "close": ["band", "बंद", "closes"],

  // ── Delivery ──
  "delivery": ["home delivery", "deliver", "डिलीवरी", "ghar delivery"],
  "डिलीवरी": ["delivery"],

  // ── Contact / phone ──
  "phone": ["call", "contact", "number", "फोन", "mobile"],
  "number": ["phone", "contact"],
  "contact": ["phone", "call", "संपर्क"],
  "संपर्क": ["contact", "phone"],
  "फोन": ["phone", "call"],

  // ── Location ──
  "कहाँ": ["where", "location", "address", "store", "shop"],
  "कहा": ["where", "location", "address", "store"],
  "पता": ["address", "location", "where"],
  "पत्ता": ["address", "location"],
  "address": ["location", "पता", "कहाँ", "पत्ता"],
  "location": ["address", "पता", "कहाँ", "store"],
  "store": ["shop", "स्टोर", "दुकान"],
  "shop": ["store", "दुकान"],
  "स्टोर": ["store", "shop", "दुकान"],
  "दुकान": ["store", "shop", "स्टोर"],

  // ── Common grocery / kirana synonyms (cross-script) ──
  "rice": ["chawal", "chaawal", "चावल", "chaval"],
  "chawal": ["rice", "चावल"],
  "chaawal": ["rice", "चावल", "chawal"],
  "चावल": ["rice", "chawal"],
  "flour": ["atta", "aata", "आटा", "maida"],
  "atta": ["flour", "आटा", "aata"],
  "aata": ["flour", "atta", "आटा"],
  "आटा": ["flour", "atta"],
  "maida": ["refined flour", "मैदा", "flour"],
  "मैदा": ["maida", "refined flour"],
  "oil": ["tel", "तेल"],
  "tel": ["oil", "तेल"],
  "तेल": ["oil", "tel"],
  "milk": ["dudh", "doodh", "दूध"],
  "dudh": ["milk", "दूध"],
  "doodh": ["milk", "दूध", "dudh"],
  "दूध": ["milk", "dudh"],
  "paneer": ["cheese", "cottage cheese", "पनीर"],
  "पनीर": ["paneer", "cheese"],
  "cheese": ["paneer", "चीज़"],
  "namak": ["salt", "नमक"],
  "salt": ["namak", "नमक"],
  "नमक": ["salt", "namak"],
  "chini": ["sugar", "शक्कर", "चीनी"],
  "cheeni": ["sugar", "शक्कर", "चीनी", "chini"],
  "sugar": ["chini", "cheeni", "चीनी", "शक्कर"],
  "चीनी": ["sugar", "chini"],
  "शक्कर": ["sugar", "chini"],
  "pani": ["water", "पानी"],
  "paani": ["water", "पानी", "pani"],
  "water": ["pani", "पानी"],
  "पानी": ["water", "pani"],
  "sabzi": ["vegetable", "सब्ज़ी"],
  "sabji": ["vegetable", "सब्ज़ी", "sabzi"],
  "vegetable": ["sabzi", "सब्ज़ी"],
  "सब्ज़ी": ["vegetable", "sabzi"],
  "phal": ["fruit", "फल"],
  "fal": ["fruit", "फल", "phal"],
  "fruit": ["phal", "फल"],
  "फल": ["fruit", "phal"],
  "dal": ["lentils", "दाल", "pulses"],
  "दाल": ["dal", "lentils"],
  "lentils": ["dal", "दाल"],
  "pulses": ["dal", "दाल"],

  // ── Warranty / document terms (English ↔ Hindi) ──
  "warranty": ["guarantee", "वारंटी", "guaranty"],
  "guarantee": ["warranty", "गारंटी"],
  "वारंटी": ["warranty", "guarantee"],
  "गारंटी": ["guarantee", "warranty"],
  "manual": ["guide", "निर्देश", "instructions"],
  "guide": ["manual", "instructions", "गाइड"],
  "instructions": ["manual", "guide", "निर्देश"],
  "निर्देश": ["instructions", "manual"],
  "policy": ["नियम", "पॉलिसी", "rules"],
  "पॉलिसी": ["policy", "rules"],
  "नियम": ["policy", "rules"],
  "return": ["वापसी", "refund"],
  "वापसी": ["return", "refund"],
  "refund": ["return", "वापसी"],

  // ── Question words (English ↔ Hinglish ↔ Devanagari) ──
  "how": ["kaise", "kis tarah", "कैसे"],
  "kaise": ["how", "कैसे"],
  "kis tarah": ["how", "kaise", "कैसे"],
  "कैसे": ["how", "kaise"],
  "what": ["kya", "क्या"],
  "kya": ["what", "क्या"],
  "क्या": ["what", "kya"],
  "why": ["kyun", "kyu", "क्यों"],
  "kyun": ["why", "क्यों"],
  "kyu": ["why", "क्यों", "kyun"],
  "क्यों": ["why", "kyun"],
  "when": ["kab", "कब"],
  "kab": ["when", "कब"],
  "कब": ["when", "kab"],
  "where": ["kahan", "kaha", "कहाँ"],
  "kahan": ["where", "कहाँ"],
  "kaha": ["where", "कहाँ", "kahan"],

  // ── Hinglish morphological variants ──
  "kaisa": ["kaise", "कैसा"],
  "hoga": ["will be", "होगा"],
  "hai": ["is", "है", "available"],
  "है": ["is", "hai"],
  "thaa": ["was", "था"],
  "था": ["was", "thaa"],
  "hogi": ["will be", "होगी"],

  // ── Buy / order ──
  "khareed": ["buy", "purchase", "खरीद"],
  "खरीद": ["buy", "purchase", "khareed"],
  "buy": ["khareed", "खरीद", "purchase"],
  "purchase": ["buy", "खरीद"],
  "order": ["buy", "खरीद", "place order"],

  // ── P1: Business-entity synonym group ──────────────────────────────────────
  // These close the "owner ↔ founder ↔ largest equity holder" gap by letting
  // BM25 + exact-match boost catch chunks that use a different title for the
  // same role. Single-token synonyms (founder, proprietor, ceo, मालिक, स्वामी)
  // hit BM25 directly; multi-word phrases (largest equity holder, established
  // by, started by) hit the substring boost in retrieval.ts (chunkTextLower
  // .includes(qt)). Together with multi-query retrieval + HyDE in ai.ts, this
  // is what makes "Who is the owner?" match a chunk that says "largest equity
  // holder".
  "owner": [
    "founder", "proprietor", "largest equity holder", "managing director",
    "promoter", "ceo", "मालिक", "स्वामी",
  ],
  "founder": [
    "owner", "proprietor", "established by", "started by", "founded by",
    "मालिक", "स्वामी",
  ],
  "proprietor": ["owner", "founder", "मालिक", "स्वामी"],
  "promoter": ["owner", "founder", "managing director"],
  "ceo": ["managing director", "owner", "founder", "promoter"],
  "managing": ["managing director", "ceo", "owner"],
  "मालिक": ["owner", "founder", "proprietor", "स्वामी"],
  "स्वामी": ["owner", "founder", "proprietor", "मालिक"],

  "established": [
    "founded", "started", "began", "launched", "inaugurated",
    "शुरू", "स्थापना",
  ],
  "founded": ["established", "started", "began", "launched", "स्थापना"],
  "started": ["established", "founded", "began", "launched", "शुरू"],
  "began": ["established", "founded", "started", "launched"],
  "launched": ["established", "founded", "started", "began"],
  "शुरू": ["started", "established", "founded", "launched"],
  "स्थापना": ["established", "founded", "started", "launched"],

  "staff": ["employees", "team", "workers", "कर्मचारी", "टीम"],
  "employees": ["staff", "team", "workers", "कर्मचारी"],
  "team": ["staff", "employees", "workers", "टीम"],
  "workers": ["staff", "employees", "team", "कर्मचारी"],
  "कर्मचारी": ["staff", "employees", "team", "workers"],
  "टीम": ["team", "staff", "employees"],

  "vision": ["mission", "goal", "objective", "उद्देश्य", "लक्ष्य"],
  "mission": ["vision", "goal", "objective", "उद्देश्य", "लक्ष्य"],
  "goal": ["vision", "mission", "objective", "लक्ष्य"],
  "objective": ["vision", "mission", "goal", "उद्देश्य"],
  "उद्देश्य": ["vision", "mission", "goal", "objective"],
  "लक्ष्य": ["goal", "vision", "mission", "objective"],
}

export function expandQuery(query: string): string[] {
  const tokens = tokenize(query)
  const expanded = new Set<string>(tokens)

  for (const token of tokens) {
    const synonyms = SYNONYM_MAP[token.toLowerCase()]
    if (synonyms) {
      for (const syn of synonyms) {
        expanded.add(syn.toLowerCase())
      }
    }
  }

  return Array.from(expanded)
}

// ─── Synonym lookup exposed for inventory fuzzy matcher (retrieval.ts) ──────
// Returns the canonical English form for a Hinglish/Hindi word, or the word
// itself if no synonym is known. Used to expand BOTH the query and the product
// name before scoring (so "chawal" in the query matches "Rice" in the product
// name, and vice versa).
export function canonicalSynonyms(word: string): string[] {
  const lower = word.toLowerCase()
  const syns = SYNONYM_MAP[lower]
  if (!syns) return [lower]
  // Include the original + all synonyms (lowercased)
  return Array.from(new Set([lower, ...syns.map((s) => s.toLowerCase())]))
}

// ─── Reranker score normalization ────────────────────────────────────────────
/**
 * Normalize scores to 0-1 range for reranker threshold comparison.
 * NVIDIA RAG recommends RERANKER_SCORE_THRESHOLD of 0.3-0.5.
 */
export function normalizeScores(scores: number[]): number[] {
  if (scores.length === 0) return []
  const max = Math.max(...scores)
  const min = Math.min(...scores)
  const range = max - min
  if (range === 0) return scores.map(() => 1)
  return scores.map((s) => (s - min) / range)
}

// ─── Document type detection ──────────────────────────────────────────────────
export function getFileType(filename: string): string {
  const ext = filename.split(".").pop()?.toLowerCase() || ""
  if (["pdf"].includes(ext)) return "pdf"
  if (["doc", "docx"].includes(ext)) return "docx"
  if (["xls", "xlsx"].includes(ext)) return "xlsx"
  if (["csv"].includes(ext)) return "csv"
  if (["txt"].includes(ext)) return "txt"
  if (["png", "jpg", "jpeg", "gif", "webp"].includes(ext)) return "image"
  return "txt"
}
