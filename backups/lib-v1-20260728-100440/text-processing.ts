// Text processing utilities — chunking + TF-IDF for real RAG retrieval.
// No external vector DB needed; works on top of SQLite-stored term maps.

// ─── Tokenization ─────────────────────────────────────────────────────────────
const STOPWORDS = new Set([
  "a","an","the","and","or","but","is","are","was","were","be","been","being",
  "have","has","had","do","does","did","will","would","should","could","may",
  "might","must","shall","can","need","of","in","on","at","to","for","with",
  "by","from","up","about","into","through","during","before","after","above",
  "below","between","this","that","these","those","i","you","he","she","it",
  "we","they","them","their","what","which","who","whom","whose","when","where",
  "why","how","all","each","every","both","few","more","most","other","some",
  "such","no","nor","not","only","own","same","so","than","too","very","just",
  "hai","hai?","kya","ka","ki","ke","ko","me","se","aur","ya","toh","bhi","nahi",
  "ho","tha","thi","ne","par","ek","kuch","jab","tab","yeh","woh","mere","tera",
  "mera","meri","aap","tum","main","muje","mujhe","uska","uski","iska","iski",
  "price","cost","how","much","what","tell","about","please","give","me","get",
])

export function tokenize(text: string): string[] {
  const cleaned = text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
  if (!cleaned) return []
  return cleaned.split(" ").filter((t) => t.length > 1 && !STOPWORDS.has(t))
}

// ─── Chunking (sliding window by words, ~500 tokens ≈ 380 words, 80-token overlap) ──
export interface Chunk {
  index: number
  text: string
  terms: Record<string, number> // term frequency
}

export function chunkText(text: string, targetWords = 380, overlapWords = 60): string[] {
  const words = text.split(/\s+/).filter(Boolean)
  if (words.length === 0) return []
  if (words.length <= targetWords) return [text.trim()]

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

// ─── TF-IDF style term-frequency vector ──────────────────────────────────────
// We store per-chunk term frequencies; at query time we compute cosine similarity
// using the global document-frequency (IDF) weights derived from all chunks of the tenant.
export function termFrequency(text: string): Record<string, number> {
  const tokens = tokenize(text)
  const tf: Record<string, number> = {}
  for (const t of tokens) tf[t] = (tf[t] || 0) + 1
  // normalize by max frequency (log normalization)
  const max = Math.max(1, ...Object.values(tf))
  for (const k of Object.keys(tf)) tf[k] = 0.5 + 0.5 * (tf[k] / max)
  return tf
}

// ─── Cosine similarity over sparse term maps ──────────────────────────────────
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

// ─── Build IDF from a collection of term-frequency maps ──────────────────────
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
