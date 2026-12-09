// WhatsApp channel adapter — converts RichResponse → sequence of WhatsApp messages.
// Phase 3: enables the chatbot to send carousels, images, buttons, lists, documents
// via WhatsApp Cloud API, not just plain text.

import type { RichResponse, RichBlock } from "./rich-response"
import type { WhatsAppOutbound, WhatsAppCarouselCard } from "./whatsapp-multimodal"
import {
  buildTextMessage,
  buildImageMessage,
  buildButtonMessage,
  buildListMessage,
  buildCarouselMessage,
} from "./whatsapp-multimodal"

/**
 * Split text into chunks ≤ maxChars (respecting word boundaries).
 */
function chunkText(text: string, maxChars: number = 1024): string[] {
  if (text.length <= maxChars) return [text]
  const chunks: string[] = []
  let current = ""
  const words = text.split(" ")
  for (const word of words) {
    if ((current + " " + word).length > maxChars) {
      if (current) chunks.push(current.trim())
      current = word
    } else {
      current += (current ? " " : "") + word
    }
  }
  if (current.trim()) chunks.push(current.trim())
  return chunks
}

/**
 * Convert a RichResponse into a sequence of WhatsApp outbound messages.
 * Order: text first (split if >1024), then rich blocks, then suggestions as buttons.
 */
// Config for the channel adapter (currently unused but reserved for future
// per-tenant WhatsApp config like custom headers, API version, etc.)
export interface WhatsAppAdapterConfig {
  apiVersion?: string
  delayBetweenMessages?: number
}

export async function richResponseToWhatsApp(
  response: RichResponse,
  phoneNumber: string,
  _tenantId?: string,
  _config?: WhatsAppAdapterConfig,
): Promise<WhatsAppOutbound[]> {
  const messages: WhatsAppOutbound[] = []

  // 1. Text body (split if > 1024 chars per WhatsApp limit)
  if (response.text) {
    const chunks = chunkText(response.text, 1024)
    for (const chunk of chunks) {
      messages.push(buildTextMessage(phoneNumber, chunk))
    }
  }

  // 2. Rich blocks
  if (response.rich && response.rich.length > 0) {
    for (const block of response.rich) {
      const blockMsgs = richBlockToWhatsApp(block, phoneNumber)
      messages.push(...blockMsgs)
    }
  }

  // 3. Suggestions as buttons (if ≤3) or list (if >3)
  if (response.suggestions && response.suggestions.length > 0) {
    if (response.suggestions.length <= 3) {
      messages.push(
        buildButtonMessage(
          phoneNumber,
          "Quick replies:",
          response.suggestions.map((s, i) => ({ id: `suggestion_${i}`, title: s })),
        ),
      )
    } else {
      messages.push(
        buildListMessage(
          phoneNumber,
          "Tap to see options:",
          "View options",
          "Quick replies",
          [{ title: "Suggestions", rows: response.suggestions.map((s, i) => ({ id: `suggestion_${i}`, title: s })) }],
        ),
      )
    }
  }

  // 4. CTA as a button on the last message (if any)
  if (response.cta && messages.length > 0) {
    // Merge CTA into the last text message as a button
    const lastMsg = messages[messages.length - 1]
    if (lastMsg.type === "text") {
      // Convert last text to button message
      messages[messages.length - 1] = buildButtonMessage(
        phoneNumber,
        lastMsg.text?.body || "",
        [{ id: response.cta.action, title: response.cta.label.slice(0, 20) }],
      )
    }
  }

  // If no messages were generated, send the text fallback
  if (messages.length === 0 && response.text) {
    messages.push(buildTextMessage(phoneNumber, response.text))
  }

  return messages
}

/**
 * Convert a single RichBlock to WhatsApp message(s).
 */
function richBlockToWhatsApp(block: RichBlock, phoneNumber: string): WhatsAppOutbound[] {
  switch (block.type) {
    case "image":
      return [buildImageMessage(phoneNumber, block.url, block.caption)]

    case "product_card":
      // Send as text (WhatsApp product messages require catalog setup)
      const priceStr = block.price ? `Price: ${block.price}\n` : ""
      const stockStr = block.inStock !== undefined ? `In stock: ${block.inStock ? "Yes" : "No"}\n` : ""
      const descStr = block.description ? `\n${block.description}` : ""
      return [buildTextMessage(phoneNumber, `📦 ${block.name}\n${priceStr}${stockStr}${descStr}`)]

    case "buttons":
      return [
        buildButtonMessage(
          phoneNumber,
          block.title,
          block.buttons.map((b) => ({ id: b.action, title: b.label })),
        ),
      ]

    case "list":
      return [
        buildListMessage(
          phoneNumber,
          block.title,
          "View options",
          block.title,
          [{ title: "Options", rows: block.options.map((o) => ({ id: o.label, title: o.label, description: o.description })) }],
        ),
      ]

    case "carousel":
      const cards: WhatsAppCarouselCard[] = block.items.map((item) => ({
        header: item.image ? { type: "image" as const, image: { link: item.image } } : undefined,
        body: { text: `${item.title}${item.subtitle ? `\n${item.subtitle}` : ""}${item.price ? `\nPrice: ${item.price}` : ""}${item.description ? `\n${item.description}` : ""}` },
        buttons: item.button
          ? [{ type: "reply" as const, title: item.button.label.slice(0, 25), id: item.button.action }]
          : [],
      }))
      return [buildCarouselMessage(phoneNumber, block.title, cards)]

    case "offer":
      const discountStr = block.discount ? `Discount: ${block.discount}\n` : ""
      const validStr = block.validUntil ? `Valid until: ${block.validUntil}` : ""
      return [buildTextMessage(phoneNumber, `🎉 ${block.title}\n${block.description}\n${discountStr}${validStr}`)]

    default:
      return []
  }
}
