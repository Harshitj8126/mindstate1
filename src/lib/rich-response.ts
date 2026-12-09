// ─────────────────────────────────────────────────────────────────────────────
// rich-response.ts — Channel-agnostic RichResponse schema + parsing helpers
//
// Cited from: docs/RESEARCH-CHATBOT-ARCHITECTURE.md §2.3 + §6
// Pattern: the LLM emits a structured JSON envelope when the answer involves
// products, prices, or offers; otherwise it emits plain text. Both the web
// widget and the WhatsApp adapter consume the SAME RichResponse shape, then
// channel-specific formatters (response-formatter.ts) translate it into the
// rendering payload for that channel.
// ─────────────────────────────────────────────────────────────────────────────

// ─── Carousel item (one card inside a carousel block) ─────────────────────────
export interface CarouselItem {
  title: string
  subtitle?: string
  image?: string
  price?: string
  description?: string
  button?: { label: string; action: string }
}

// ─── RichBlock — discriminated union of structured content blocks ────────────
export type RichBlock =
  | { type: "carousel"; title: string; items: CarouselItem[] }
  | {
      type: "product_card"
      name: string
      price?: string
      image?: string
      description?: string
      inStock?: boolean
    }
  | { type: "image"; url: string; caption?: string }
  | { type: "buttons"; title: string; buttons: { label: string; action: string }[] }
  | { type: "list"; title: string; options: { label: string; description?: string }[] }
  | {
      type: "offer"
      title: string
      description: string
      discount?: string
      validUntil?: string
    }

// ─── Call-to-action button ────────────────────────────────────────────────────
export interface CTA {
  label: string
  action: string
}

// ─── Response metadata (sources, confidence, timing) ─────────────────────────
export interface ResponseMeta {
  sources?: string[]
  confidence?: number
  responseMs?: number
}

// ─── RichResponse — the channel-agnostic envelope the LLM produces ───────────
export interface RichResponse {
  /** Plain-text answer. ALWAYS present — used as WhatsApp text fallback + for
   *  screen readers + for SMS channel. */
  text: string
  /** Optional rich content blocks (rendered by web widget, adapted by WhatsApp). */
  rich?: RichBlock[]
  /** Suggested follow-up questions (rendered as quick-reply chips). */
  suggestions?: string[]
  /** Call-to-action button (e.g. "Book now", "Order on WhatsApp"). */
  cta?: CTA
  /** Response metadata. */
  meta?: ResponseMeta
}

// ─── JSON envelope shape the LLM emits when in rich mode ──────────────────────
// (we accept partial / loosely-typed payloads from the LLM and normalize them)
interface RawRichEnvelope {
  text?: unknown
  rich?: unknown
  suggestions?: unknown
  cta?: unknown
  meta?: unknown
}

// ─── Type guards for RichBlock validation ─────────────────────────────────────
function isString(v: unknown): v is string {
  return typeof v === "string" && v.length > 0
}
function isStringOptional(v: unknown): v is string | undefined {
  return v === undefined || typeof v === "string"
}
function isBooleanOptional(v: unknown): v is boolean | undefined {
  return v === undefined || typeof v === "boolean"
}
function isStringArray(v: unknown): v is string[] {
  return Array.isArray(v) && v.every((x) => typeof x === "string")
}
function isButtonArray(v: unknown): v is { label: string; action: string }[] {
  return (
    Array.isArray(v) &&
    v.length > 0 &&
    v.every((b) => b && typeof b === "object" && isString(b.label) && isString(b.action))
  )
}

// ─── Normalize a single raw block into a valid RichBlock (or null if invalid) ─
function normalizeBlock(raw: unknown): RichBlock | null {
  if (!raw || typeof raw !== "object" || !("type" in raw)) return null
  const b = raw as Record<string, unknown>
  switch (b.type) {
    case "carousel": {
      if (!isString(b.title)) return null
      if (!Array.isArray(b.items) || b.items.length === 0) return null
      const items: CarouselItem[] = []
      for (const it of b.items) {
        if (!it || typeof it !== "object" || !("title" in it)) continue
        const i = it as Record<string, unknown>
        const item: CarouselItem = { title: String(i.title) }
        if (isString(i.subtitle)) item.subtitle = i.subtitle
        if (isString(i.image)) item.image = i.image
        if (isString(i.price)) item.price = i.price
        if (isString(i.description)) item.description = i.description
        if (
          i.button &&
          typeof i.button === "object" &&
          isString((i.button as any).label) &&
          isString((i.button as any).action)
        ) {
          item.button = {
            label: String((i.button as any).label),
            action: String((i.button as any).action),
          }
        }
        items.push(item)
      }
      if (items.length === 0) return null
      return { type: "carousel", title: b.title, items }
    }
    case "product_card": {
      if (!isString(b.name)) return null
      return {
        type: "product_card",
        name: b.name,
        price: isStringOptional(b.price) ? b.price : undefined,
        image: isStringOptional(b.image) ? b.image : undefined,
        description: isStringOptional(b.description) ? b.description : undefined,
        inStock: isBooleanOptional(b.inStock) ? b.inStock : undefined,
      }
    }
    case "image": {
      if (!isString(b.url)) return null
      return {
        type: "image",
        url: b.url,
        caption: isStringOptional(b.caption) ? b.caption : undefined,
      }
    }
    case "buttons": {
      if (!isString(b.title)) return null
      if (!isButtonArray(b.buttons)) return null
      return { type: "buttons", title: b.title, buttons: b.buttons }
    }
    case "list": {
      if (!isString(b.title)) return null
      if (!Array.isArray(b.options) || b.options.length === 0) return null
      const opts: { label: string; description?: string }[] = []
      for (const o of b.options) {
        if (!o || typeof o !== "object" || !("label" in o)) continue
        const op = o as Record<string, unknown>
        if (!isString(op.label)) continue
        opts.push({
          label: op.label,
          description: isString(op.description) ? op.description : undefined,
        })
      }
      if (opts.length === 0) return null
      return { type: "list", title: b.title, options: opts }
    }
    case "offer": {
      if (!isString(b.title) || !isString(b.description)) return null
      return {
        type: "offer",
        title: b.title,
        description: b.description,
        discount: isStringOptional(b.discount) ? b.discount : undefined,
        validUntil: isStringOptional(b.validUntil) ? b.validUntil : undefined,
      }
    }
    default:
      return null
  }
}

// ─── parseRichResponse — convert the LLM's raw text response into RichResponse ─
//
// The LLM emits ONE of:
//   1. Plain text — "Yes, we have basmati rice at ₹450/kg."
//   2. A JSON envelope — `{"text":"...","rich":[...],"suggestions":[...]}`
//
// This function attempts JSON.parse on the raw text; if it succeeds AND the
// result has a `text` field, we normalize it into a RichResponse. Otherwise
// (parse error OR no text field), we return {text: raw} as the plain-text
// fallback.
export function parseRichResponse(raw: string): RichResponse {
  if (!raw || typeof raw !== "string") return { text: "" }

  const trimmed = raw.trim()

  // Quick reject: doesn't look like JSON
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) {
    return { text: raw }
  }

  // Strip markdown code fences if the LLM wrapped the JSON in ```json ... ```
  const fenceMatch = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i)
  const candidate = fenceMatch ? fenceMatch[1] : trimmed

  let parsed: unknown
  try {
    parsed = JSON.parse(candidate)
  } catch {
    // Not valid JSON → plain text fallback (return the ORIGINAL raw, not the
    // fenced version, so the customer sees what the LLM actually wrote).
    return { text: raw }
  }

  if (!parsed || typeof parsed !== "object") {
    return { text: raw }
  }

  const env = parsed as RawRichEnvelope

  // Must have a `text` field to qualify as a RichResponse envelope
  if (!isString(env.text)) {
    return { text: raw }
  }

  const out: RichResponse = { text: env.text }

  // Normalize rich blocks (drop any that fail validation)
  if (Array.isArray(env.rich) && env.rich.length > 0) {
    const blocks: RichBlock[] = []
    for (const b of env.rich) {
      const norm = normalizeBlock(b)
      if (norm) blocks.push(norm)
    }
    if (blocks.length > 0) out.rich = blocks
  }

  // Suggestions
  if (isStringArray(env.suggestions) && env.suggestions.length > 0) {
    out.suggestions = env.suggestions.slice(0, 5) // cap at 5 chips
  }

  // CTA
  if (
    env.cta &&
    typeof env.cta === "object" &&
    isString((env.cta as any).label) &&
    isString((env.cta as any).action)
  ) {
    out.cta = {
      label: String((env.cta as any).label),
      action: String((env.cta as any).action),
    }
  }

  // Meta (best-effort — never trust LLM numbers blindly)
  if (env.meta && typeof env.meta === "object") {
    const m = env.meta as Record<string, unknown>
    const meta: ResponseMeta = {}
    if (isStringArray(m.sources)) meta.sources = m.sources
    if (typeof m.confidence === "number" && m.confidence >= 0 && m.confidence <= 1) {
      meta.confidence = m.confidence
    }
    if (typeof m.responseMs === "number" && m.responseMs >= 0) {
      meta.responseMs = Math.round(m.responseMs)
    }
    if (Object.keys(meta).length > 0) out.meta = meta
  }

  return out
}

// ─── buildRichSystemPrompt — appends rich-response instructions to a base prompt ─
//
// This is APPENDED to (not replacing) the existing industry-specific system
// prompt. It tells the LLM: "When the answer involves products/prices/offers,
// respond as JSON; otherwise plain text." This is Pattern B (mixed mode) from
// the research doc §2.7 — recommended for our existing pipeline since the
// plain-text fallback remains the default and the LLM opts into JSON only when
// rich content adds value.
export function buildRichSystemPrompt(context: string, businessType: string): string {
  // Industry-specific hints — tell the LLM what kinds of rich blocks make
  // sense for this business type. (Purely advisory; the LLM can still emit
  // any block type.)
  const industryHints: Record<string, string> = {
    retail: "Use 'carousel' for product comparisons, 'product_card' for single-product detail, 'offer' for discounts.",
    kirana: "Use 'product_card' for single-item price/stock, 'list' for catalog browsing, 'offer' for daily deals.",
    medical_store: "Use 'product_card' for medicine details (with inStock), 'buttons' for generic-vs-branded choice.",
    restaurant: "Use 'list' for menu categories, 'carousel' for today's specials, 'buttons' for reservation slots.",
    real_estate: "Use 'carousel' for property listings (image + price + button to book site visit), 'buttons' for project choices.",
    electronics: "Use 'product_card' for item specs (image + price + inStock), 'carousel' for comparing variants.",
    salon: "Use 'list' for services, 'buttons' for appointment slots, 'offer' for festive packages.",
    travel: "Use 'carousel' for destination/itinerary options (image + price + button), 'offer' for seasonal deals.",
    auto: "Use 'product_card' for vehicle specs, 'list' for service packages, 'offer' for service discounts.",
  }
  const hint = industryHints[businessType] || industryHints.retail

  return `

═══ RICH RESPONSE MODE (channel-agnostic) ═══
You have TWO response modes. Pick ONE per turn based on what the customer needs:

MODE A — PLAIN TEXT (default for most turns):
Respond with plain text only. No JSON, no markdown, no code blocks.
Use this for: greetings, single-line answers, follow-up clarifications, hours, location, conversational replies.

MODE B — STRUCTURED JSON (use ONLY when the answer involves products, prices, offers, OR multi-option choices):
Respond with a single JSON object on ONE line, matching this schema EXACTLY:
{
  "text": "<plain-text answer — always present, used as WhatsApp/SMS fallback>",
  "rich": [ <one or more rich blocks> ],
  "suggestions": [ "<short follow-up question>", "<short follow-up question>" ]
}

Rich block types you may emit (pick the one that best fits the answer):
- {"type":"carousel","title":"<carousel title>","items":[{"title":"...","subtitle":"...","image":"<URL>","price":"₹...","description":"...","button":{"label":"...","action":"..."}}]}
- {"type":"product_card","name":"...","price":"₹...","image":"<URL>","description":"...","inStock":true}
- {"type":"image","url":"<URL>","caption":"..."}
- {"type":"buttons","title":"<prompt>","buttons":[{"label":"...","action":"..."}]}
- {"type":"list","title":"<prompt>","options":[{"label":"...","description":"..."}]}
- {"type":"offer","title":"...","description":"...","discount":"10%","validUntil":"2025-12-31"}

INDUSTRY HINT (${businessType}): ${hint}

RULES:
1. The "text" field is MANDATORY and must be a complete, plain-text answer suitable for SMS/WhatsApp (under 1500 chars). NEVER leave it empty. The text must be self-contained — even if the rich blocks are stripped, the customer still gets a useful answer.
2. ONLY use real image URLs that appear in the knowledge context or inventory data. NEVER invent URLs.
3. NEVER emit markdown (no **, ##, or code blocks) inside the "text" field.
4. Suggestions are 1-3 short follow-up questions the customer might ask next. Make them specific to THIS turn, not generic.
5. If the answer doesn't benefit from rich content, use MODE A (plain text). Don't force JSON when it adds no value.
6. Output ONE mode only. Do not mix plain text outside JSON when using MODE B.
7. When using MODE B, output the JSON on a SINGLE line — do not pretty-print.

CONTEXT (for grounding only — do not echo this in your response):
${context.slice(0, 2000)}`
}
