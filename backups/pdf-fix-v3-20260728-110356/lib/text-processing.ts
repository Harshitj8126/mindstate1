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
 */
const SYNONYM_MAP: Record<string, string[]> = {
  // Price queries
  "price": ["cost", "rate", "kitna", "kitne", "dam", "kimat", "kimt", "मूल्य", "दाम"],
  "cost": ["price", "rate", "kitna", "dam"],
  "rate": ["price", "cost"],
  "kitna": ["price", "cost", "कितना"],
  "kitne": ["price", "cost", "कितने"],
  "dam": ["price", "cost", "दाम"],
  "मूल्य": ["price", "cost", "दाम"],
  "दाम": ["price", "cost"],
  // Stock queries
  "available": ["stock", "hai", "milega", "milegi", "उपलब्ध", "स्टॉक"],
  "stock": ["available", "inventory", "स्टॉक"],
  "milega": ["available", "stock", "मिलेगा"],
  "milegi": ["available", "stock"],
  "उपलब्ध": ["available", "stock"],
  "स्टॉक": ["stock", "available"],
  // Quantity
  "hai": ["available", "is", "है"],
  "नहीं": ["not", "no", "nahi"],
  "nahi": ["not", "no", "नहीं"],
  // Greetings
  "namaste": ["hello", "hi", "नमस्ते"],
  "नमस्ते": ["namaste", "hello"],
  // Business hours
  "khulta": ["open", "opens", "timing", "खुलता"],
  "timing": ["hours", "khulta", "samay", "समय"],
  "samay": ["time", "timing", "समय"],
  "band": ["close", "closes", "बंद"],
  // Delivery
  "delivery": ["home delivery", "deliver", "डिलीवरी"],
  "डिलीवरी": ["delivery"],
  // Contact
  "phone": ["call", "contact", "number", "फोन"],
  "number": ["phone", "contact"],
  // Location
  "कहाँ": ["where", "location", "address", "store", "shop"],
  "कहा": ["where", "location", "address", "store"],
  "पता": ["address", "location", "where"],
  "address": ["location", "पता", "कहाँ", "पत्ता"],
  "location": ["address", "पता", "कहाँ", "store"],
  "store": ["shop", "स्टोर", "दुकान"],
  "shop": ["store", "दुकान"],
  "स्टोर": ["store", "shop", "दुकान"],
  "दुकान": ["store", "shop", "स्टोर"],
  "नमस्ते": ["namaste", "hello", "hi"],
  "नमस्कार": ["namaste", "hello"],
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
