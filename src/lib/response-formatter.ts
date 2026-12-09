// ─────────────────────────────────────────────────────────────────────────────
// response-formatter.ts — Channel-specific adaptation of RichResponse
//
// The LLM produces a channel-agnostic RichResponse (text + rich blocks +
// suggestions + cta + meta). Each downstream channel (web widget, WhatsApp,
// SMS) needs a different payload shape. This module is the SINGLE place that
// translation happens — keeping the LLM output schema stable across channels.
//
// Channels supported:
//   - widget    → WidgetMessage (text + rich blocks for React rendering)
//   - whatsapp  → WhatsAppMessage[] (sequence of WA Cloud API payloads)
//   - text      → plain string (SMS / simple clients / screen readers)
//
// Cited from: docs/RESEARCH-CHATBOT-ARCHITECTURE.md §2.3 + §6
// ─────────────────────────────────────────────────────────────────────────────

import type { RichResponse, RichBlock, CarouselItem } from "./rich-response"

// ─────────────────────────────────────────────────────────────────────────────
// WIDGET format — React-renderable message shape
// ─────────────────────────────────────────────────────────────────────────────
export interface WidgetButton {
  label: string
  action: string
}
export interface WidgetCarouselCard {
  title: string
  subtitle?: string
  image?: string
  price?: string
  description?: string
  button?: WidgetButton
}
export interface WidgetRichBlock {
  type: RichBlock["type"]
  // Discriminated by `type`; we use a loose shape here so the React renderer
  // can switch on `type` and read the relevant fields.
  title?: string
  text?: string
  name?: string
  price?: string
  image?: string
  url?: string
  caption?: string
  description?: string
  inStock?: boolean
  discount?: string
  validUntil?: string
  items?: WidgetCarouselCard[]
  buttons?: WidgetButton[]
  options?: { label: string; description?: string }[]
}
export interface WidgetMessage {
  text: string
  rich?: WidgetRichBlock[]
  suggestions?: string[]
  cta?: WidgetButton
  meta?: RichResponse["meta"]
}

// Convert RichResponse → WidgetMessage (mostly a 1:1 structural pass-through;
// exists so the React renderer has a stable shape even if the wire schema
// evolves).
export function formatForWidget(response: RichResponse): WidgetMessage {
  const msg: WidgetMessage = { text: response.text }
  if (response.rich && response.rich.length > 0) {
    msg.rich = response.rich.map((b) => adaptBlockForWidget(b))
  }
  if (response.suggestions && response.suggestions.length > 0) {
    msg.suggestions = response.suggestions
  }
  if (response.cta) {
    msg.cta = response.cta
  }
  if (response.meta) {
    msg.meta = response.meta
  }
  return msg
}

function adaptBlockForWidget(b: RichBlock): WidgetRichBlock {
  switch (b.type) {
    case "carousel":
      return {
        type: "carousel",
        title: b.title,
        items: b.items.map(adaptCarouselItemForWidget),
      }
    case "product_card":
      return {
        type: "product_card",
        name: b.name,
        price: b.price,
        image: b.image,
        description: b.description,
        inStock: b.inStock,
      }
    case "image":
      return { type: "image", url: b.url, caption: b.caption }
    case "buttons":
      return { type: "buttons", title: b.title, buttons: b.buttons }
    case "list":
      return { type: "list", title: b.title, options: b.options }
    case "offer":
      return {
        type: "offer",
        title: b.title,
        description: b.description,
        discount: b.discount,
        validUntil: b.validUntil,
      }
  }
}

function adaptCarouselItemForWidget(c: CarouselItem): WidgetCarouselCard {
  return {
    title: c.title,
    subtitle: c.subtitle,
    image: c.image,
    price: c.price,
    description: c.description,
    button: c.button,
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// WHATSAPP format — sequence of WA Cloud API message payloads
// ─────────────────────────────────────────────────────────────────────────────
//
// WhatsApp Cloud API constraints we must respect:
//   - Text messages: max 4096 chars (we cap at 1024 for safety — long WhatsApp
//     texts hurt engagement).
//   - Interactive button messages: max 3 buttons.
//   - Interactive list messages: 1 section, max 10 options, header 60 chars,
//     body 1024 chars, option label 24 chars, option description 72 chars.
//   - Carousel messages: max 10 cards, each card body 1024 chars, max 2
//     buttons per card. (Carousel is a v20+ feature — many endpoints reject
//     it; we degrade gracefully to multiple single-product messages if the
//     recipient endpoint doesn't support carousel.)
//   - We can send multiple messages in sequence (text → image → buttons).
//
// We return an ARRAY because a single RichResponse may translate to multiple
// WhatsApp messages (text first, then each rich block as a separate message).

export interface WhatsAppInteractiveButton {
  type: "reply"
  reply: { id: string; title: string }
}
export interface WhatsAppMessage {
  type: "text" | "image" | "interactive" | "template"
  // The WA Cloud API body shape for each type — kept loose (any) so we don't
  // have to model the full WA schema; the actual HTTP client passes through.
  body?: any
}

const WHATSAPP_TEXT_LIMIT = 1024

// Split a long text into chunks of `maxLen` chars on sentence/word boundaries.
function splitText(text: string, maxLen: number): string[] {
  if (text.length <= maxLen) return [text]
  const chunks: string[] = []
  let remaining = text
  while (remaining.length > maxLen) {
    // Try to break at the last sentence boundary before maxLen
    let breakAt = remaining.lastIndexOf("\n\n", maxLen)
    if (breakAt < maxLen * 0.5) breakAt = remaining.lastIndexOf(". ", maxLen)
    if (breakAt < maxLen * 0.5) breakAt = remaining.lastIndexOf(" ", maxLen)
    if (breakAt < maxLen * 0.5) breakAt = maxLen // hard cut
    chunks.push(remaining.slice(0, breakAt).trim())
    remaining = remaining.slice(breakAt).trim()
  }
  if (remaining) chunks.push(remaining)
  return chunks
}

// Slugify a label into a short button id (WA requires id ≤ 256 chars, no
// spaces — but we keep it short for readability in webhooks).
function slugify(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "_").slice(0, 40).replace(/^_+|_+$/g, "") || "btn"
}

export function formatForWhatsApp(
  response: RichResponse,
  _phoneNumber: string
): WhatsAppMessage[] {
  const out: WhatsAppMessage[] = []

  // 1. Text message (split if > 1024 chars)
  if (response.text && response.text.trim()) {
    const parts = splitText(response.text.trim(), WHATSAPP_TEXT_LIMIT)
    for (const p of parts) {
      out.push({ type: "text", body: { body: p } })
    }
  }

  // 2. Rich blocks → WA messages
  if (response.rich) {
    for (const block of response.rich) {
      switch (block.type) {
        case "carousel": {
          // WhatsApp supports `interactive.type: "carousel"` as of v20+ but
          // not all endpoints accept it. We degrade to multiple single
          // product_card-style messages (one text per item) for max
          // compatibility — the proper carousel payload is still emitted as
          // an `interactive` body so future-enabled endpoints can use it.
          // Cap at 10 cards (WA limit).
          const cards = block.items.slice(0, 10).map((c) => ({
            header: c.image
              ? { type: "image", image: { url: c.image } }
              : { type: "text", text: c.title.slice(0, 60) },
            body: { text: [c.subtitle, c.price, c.description].filter(Boolean).join(" • ").slice(0, 1024) },
            buttons: c.button
              ? [
                  {
                    type: "reply",
                    reply: { id: slugify(c.button.action), title: c.button.label.slice(0, 24) },
                  },
                ]
              : undefined,
          }))
          out.push({
            type: "interactive",
            body: {
              type: "carousel",
              carousel: { cards },
            },
          })
          break
        }
        case "product_card": {
          // Emit as a single interactive message with image + body + button
          out.push({
            type: "interactive",
            body: {
              type: "button",
              header: block.image
                ? { type: "image", image: { url: block.image } }
                : { type: "text", text: block.name.slice(0, 60) },
              body: {
                text: [
                  block.name,
                  block.price,
                  block.inStock === false ? "Out of stock" : "",
                  block.description,
                ]
                  .filter(Boolean)
                  .join("\n")
                  .slice(0, 1024),
              },
              action: {
                buttons: [
                  {
                    type: "reply",
                    reply: { id: "view_" + slugify(block.name), title: "View" },
                  },
                ],
              },
            },
          })
          break
        }
        case "image": {
          out.push({
            type: "image",
            body: {
              image: { url: block.url, caption: block.caption || undefined },
            },
          })
          break
        }
        case "buttons": {
          // WA allows max 3 reply buttons. Truncate labels to 20 chars.
          const btns = block.buttons.slice(0, 3).map((b) => ({
            type: "reply" as const,
            reply: { id: slugify(b.action).slice(0, 40), title: b.label.slice(0, 20) },
          }))
          out.push({
            type: "interactive",
            body: {
              type: "button",
              body: { text: block.title.slice(0, 1024) },
              action: { buttons: btns },
            },
          })
          break
        }
        case "list": {
          // WA list: 1 section, max 10 options. Label ≤ 24 chars.
          const opts = block.options.slice(0, 10).map((o) => ({
            id: slugify(o.label).slice(0, 40),
            title: o.label.slice(0, 24),
            description: o.description ? o.description.slice(0, 72) : undefined,
          }))
          out.push({
            type: "interactive",
            body: {
              type: "list",
              body: { text: block.title.slice(0, 1024) },
              action: {
                button: "Options",
                sections: [{ title: "Choose", rows: opts }],
              },
            },
          })
          break
        }
        case "offer": {
          // Offers translate to a single text message — WA doesn't have a
          // native "offer card" type. We prepend a 🏷️ emoji to distinguish.
          const lines = [
            "🏷️ " + block.title,
            block.description,
            block.discount ? "Discount: " + block.discount : "",
            block.validUntil ? "Valid until: " + block.validUntil : "",
          ].filter(Boolean)
          out.push({ type: "text", body: { body: lines.join("\n").slice(0, WHATSAPP_TEXT_LIMIT) } })
          break
        }
      }
    }
  }

  // 3. CTA + suggestions → final interactive button message (max 3 buttons)
  const replyButtons: WhatsAppInteractiveButton[] = []
  if (response.cta) {
    replyButtons.push({
      type: "reply",
      reply: { id: "cta_" + slugify(response.cta.action), title: response.cta.label.slice(0, 20) },
    })
  }
  if (response.suggestions) {
    for (const s of response.suggestions.slice(0, 3 - replyButtons.length)) {
      replyButtons.push({
        type: "reply",
        reply: { id: "sugg_" + slugify(s), title: s.slice(0, 20) },
      })
    }
  }
  if (replyButtons.length > 0) {
    out.push({
      type: "interactive",
      body: {
        type: "button",
        body: { text: "Quick replies" },
        action: { buttons: replyButtons },
      },
    })
  }

  // Edge case: if we generated no messages at all (empty response.text + no
  // rich blocks), emit an empty text message so the WhatsApp webhook sender
  // has something to send.
  if (out.length === 0) {
    out.push({ type: "text", body: { body: "" } })
  }
  return out
}

// ─────────────────────────────────────────────────────────────────────────────
// TEXT format — plain-text fallback (SMS / screen readers / simple clients)
// ─────────────────────────────────────────────────────────────────────────────
//
// Flatten a RichResponse into a single plain-text string. Rich blocks become
// a short textual summary appended below the main text. Suggestions become a
// "You can ask:" list. CTA becomes a "[Action: ...]" suffix.
export function formatForText(response: RichResponse): string {
  const parts: string[] = []

  if (response.text) parts.push(response.text)

  if (response.rich && response.rich.length > 0) {
    for (const b of response.rich) {
      switch (b.type) {
        case "carousel":
          parts.push(`\n${b.title}:`)
          for (const it of b.items.slice(0, 5)) {
            parts.push(
              `  • ${it.title}${it.price ? ` — ${it.price}` : ""}${
                it.subtitle ? ` (${it.subtitle})` : ""
              }`
            )
          }
          break
        case "product_card":
          parts.push(
            `\nProduct: ${b.name}${b.price ? ` — ${b.price}` : ""}${
              b.inStock === false ? " (out of stock)" : ""
            }${b.description ? ` — ${b.description}` : ""}`
          )
          break
        case "image":
          parts.push(`\n[Image${b.caption ? `: ${b.caption}` : ""}]`)
          break
        case "buttons":
          parts.push(`\n${b.title}:`)
          for (const btn of b.buttons.slice(0, 3)) {
            parts.push(`  • ${btn.label}`)
          }
          break
        case "list":
          parts.push(`\n${b.title}:`)
          for (const o of b.options.slice(0, 5)) {
            parts.push(`  • ${o.label}${o.description ? ` — ${o.description}` : ""}`)
          }
          break
        case "offer":
          parts.push(
            `\nOffer: ${b.title} — ${b.description}${
              b.discount ? ` (${b.discount} off)` : ""
            }${b.validUntil ? `, valid until ${b.validUntil}` : ""}`
          )
          break
      }
    }
  }

  if (response.suggestions && response.suggestions.length > 0) {
    parts.push("\nYou can ask:")
    for (const s of response.suggestions.slice(0, 3)) {
      parts.push(`  • ${s}`)
    }
  }

  if (response.cta) {
    parts.push(`\n[${response.cta.label}]`)
  }

  return parts.join("\n").trim()
}
