// Web Search service — integrates Z.AI SDK's built-in web_search + page_reader
// functions into the chatbot pipeline. When the RAG system has no answer and
// the question requires latest/real-time information, this service:
//   1. Searches the web for relevant results
//   2. Reads the top results for detailed content
//   3. Returns a synthesized answer using the search results as context
//
// This is the 5th knowledge source (after documents, inventory, industry data,
// and general LLM knowledge) — used specifically for:
//   - Latest news, prices, weather, events
//   - Real-time information (cricket scores, stock prices, festival dates)
//   - Questions where the LLM's training data is outdated

import ZAI from "z-ai-web-dev-sdk"
import type { SearchFunctionResultItem } from "z-ai-web-dev-sdk"

let zaiInstance: Awaited<ReturnType<typeof ZAI.create>> | null = null

async function getZai() {
  if (!zaiInstance) zaiInstance = await ZAI.create()
  return zaiInstance
}

export interface WebSearchResult {
  query: string
  results: SearchFunctionResultItem[]
  answer: string
  sources: { title: string; url: string; snippet: string }[]
  durationMs: number
}

/**
 * Determine if a question needs web search (real-time/latest info).
 * Uses keyword + pattern detection — NOT an LLM call (keeps it fast).
 */
export function needsWebSearch(message: string): boolean {
  const lower = message.toLowerCase()
  // Patterns that indicate a need for real-time/latest information
  const patterns = [
    /\blatest\b/i, /\btoday\b/i, /\bnow\b/i, /\bcurrent\b/i, /\brecent\b/i,
    /\bnews\b/i, /\bupdate\b/i, /\bscore\b/i, /\bresult\b/i,
    /\bweather\b/i, /\btemperature\b/i, /\bforecast\b/i,
    /\bstock price\b/i, /\bshare price\b/i, /\bmarket\b/i,
    /\bcricket\b/i, /\bmatch\b/i, /\bgold rate\b/i, /\bgold price\b/i,
    /\bexchange rate\b/i, /\bdollar\b/i, /\brupee\b/i, /\busd\b/i, /\binr\b/i,
    /\bfestival\b/i, /\bholiday\b/i, /\bbank holiday\b/i,
    /\btrain\b/i, /\bflight\b/i, /\bpnr\b/i, /\bstatus\b/i,
    /\b2026\b/i, /\b2025\b/i, /\bthis year\b/i, /\bthis month\b/i,
    /\bbreaking\b/i, /\bjus+t\b/i, /\bnew\b/i,
    /\baaj\b/i, /\baaj ka\b/i, /\b最新\b/i,
    /\bआज\b/i, /\bवर्तमान\b/i, /\bताज़ा\b/i, /\bनया\b/i,
    /\bदाम आज\b/i, /\bभाव आज\b/i, /\bन्यूज़\b/i,
  ]
  return patterns.some((p) => p.test(lower))
}

/**
 * Search the web for a query and synthesize an answer using the search results.
 * Pipeline:
 *   1. Call zai.functions.invoke('web_search', {query, num: 5})
 *   2. Read the top 2 results via zai.functions.invoke('page_reader', {url})
 *   3. Pass the search results + page content to the LLM with a system prompt
 *      that instructs it to synthesize an answer from the search results.
 *   4. Return the answer + sources.
 */
export async function webSearchAndAnswer(
  query: string,
  options?: {
    businessName?: string
    language?: string
    numResults?: number
  }
): Promise<WebSearchResult> {
  const start = Date.now()
  const zai = await getZai()
  const num = options?.numResults || 5
  const language = options?.language || "en"

  // Step 1: Web search
  let searchResults: SearchFunctionResultItem[] = []
  try {
    searchResults = await zai.functions.invoke("web_search", { query, num })
  } catch (err: any) {
    console.error("[web-search] search failed:", err?.message)
    return {
      query,
      results: [],
      answer: "I couldn't search the web right now. Please try again later. 😊",
      sources: [],
      durationMs: Date.now() - start,
    }
  }

  if (!searchResults || searchResults.length === 0) {
    return {
      query,
      results: [],
      answer: "I couldn't find any results for that. Could you try rephrasing? 😊",
      sources: [],
      durationMs: Date.now() - start,
    }
  }

  // Step 2: Read top 2 results for detailed content
  const pages: { title: string; url: string; content: string }[] = []
  for (const result of searchResults.slice(0, 2)) {
    try {
      const page = await zai.functions.invoke("page_reader", { url: result.url })
      if (page?.data?.html) {
        // Extract text from HTML (strip tags)
        const textContent = page.data.html
          .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, "")
          .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, "")
          .replace(/<[^>]+>/g, " ")
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 3000) // Cap at 3000 chars to keep LLM context manageable
        pages.push({
          title: page.data.title || result.name,
          url: result.url,
          content: textContent,
        })
      }
    } catch (err: any) {
      // Skip pages that fail to load
      console.error("[web-search] page_reader failed for", result.url, ":", err?.message)
    }
  }

  // Step 3: Build context from search results + page content
  const contextParts: string[] = []
  contextParts.push("Web search results:")
  for (const r of searchResults.slice(0, 5)) {
    contextParts.push(`- ${r.name}\n  ${r.snippet}\n  URL: ${r.url}`)
  }
  if (pages.length > 0) {
    contextParts.push("\nDetailed page content:")
    for (const p of pages) {
      contextParts.push(`[${p.title}]\n${p.content.slice(0, 1500)}`)
    }
  }

  const context = contextParts.join("\n\n")

  // Step 4: Synthesize answer using LLM
  const langInstruction = language !== "en"
    ? `IMPORTANT: Respond in ${language} script.`
    : ""

  const systemPrompt = `You are a helpful assistant for ${options?.businessName || "a business"} in India. A customer asked a question that requires the latest information from the web. Use the web search results below to answer their question accurately.

Rules:
1. Answer based ONLY on the web search results provided below. Do NOT make up information.
2. If the search results don't contain the answer, say: "I couldn't find that information online. 😊"
3. Use emojis naturally — 📰📈🌤️🏏 etc.
4. Keep it concise: 1-3 sentences.
5. Match the customer's language. ${langInstruction}
6. Use ₹ for Indian rupees.
7. Plain text only — no markdown.

WEB SEARCH RESULTS:
${context}`

  let answer = ""
  try {
    const completion = await zai.chat.completions.create({
      messages: [
        { role: "assistant", content: systemPrompt },
        { role: "user", content: query },
      ],
      thinking: { type: "disabled" },
    } as any)
    answer = (completion.choices?.[0]?.message?.content || "").trim()
      .replace(/\*\*/g, "")
      .replace(/^#{1,6}\s+/gm, "")
  } catch (err: any) {
    console.error("[web-search] LLM synthesis failed:", err?.message)
    // Fallback: return the top search result snippet as the answer
    answer = searchResults[0]?.snippet
      ? `Based on web search: ${searchResults[0].snippet} 📰`
      : "I found some results but couldn't process them. Please try again. 😊"
  }

  return {
    query,
    results: searchResults,
    answer,
    sources: searchResults.slice(0, 5).map((r) => ({
      title: r.name,
      url: r.url,
      snippet: r.snippet,
    })),
    durationMs: Date.now() - start,
  }
}

/**
 * Check if web search is available (Z.AI SDK initialized).
 */
export async function webSearchAvailable(): Promise<boolean> {
  try {
    await getZai()
    return true
  } catch {
    return false
  }
}
