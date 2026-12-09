// WhatsApp multimodal message builders — constructs Cloud API v20+ message payloads
// for text, image, document, audio, interactive buttons, lists, and carousels.
// Phase 3 of the enterprise chatbot upgrade.

export interface WhatsAppOutbound {
  messaging_product: "whatsapp"
  to: string
  type: "text" | "image" | "document" | "audio" | "interactive" | "template" | "location"
  recipient_type?: "individual"
  text?: { body: string; preview_url?: boolean }
  image?: { id?: string; link?: string; caption?: string }
  document?: { id?: string; link?: string; filename: string; caption?: string }
  audio?: { id?: string; link?: string }
  interactive?: WhatsAppInteractive
  context?: { message_id: string } // for replies
}

export interface WhatsAppInteractive {
  type: "button" | "list" | "carousel" | "location_request" | "product" | "product_list"
  header?: { type: "text" | "image" | "video" | "document"; text?: string; image?: { link: string }; video?: { link: string } }
  body: { text: string }
  footer?: { text: string }
  action: WhatsAppAction
}

export interface WhatsAppAction {
  buttons?: { type: "reply"; reply: { id: string; title: string } }[]
  button?: string // for list — the button text that opens the list
  sections?: { title: string; rows: { id: string; title: string; description?: string }[] }[]
  cards?: WhatsAppCarouselCard[]
  name?: string // for product messages
}

export interface WhatsAppCarouselCard {
  header?: { type: "image" | "video"; image?: { link: string }; video?: { link: string } }
  body: { text: string }           // max 1024 chars
  footer?: { text: string }        // max 60 chars
  buttons: { type: "reply" | "url" | "phone_number" | "cta"; title: string; id?: string; url?: string; phone_number?: string }[]
}

// ─── Message builders ────────────────────────────────────────────────────────

export function buildTextMessage(to: string, text: string, replyToId?: string): WhatsAppOutbound {
  const msg: WhatsAppOutbound = {
    messaging_product: "whatsapp",
    to,
    type: "text",
    text: { body: text, preview_url: true },
  }
  if (replyToId) msg.context = { message_id: replyToId }
  return msg
}

export function buildImageMessage(to: string, imageUrl: string, caption?: string): WhatsAppOutbound {
  return {
    messaging_product: "whatsapp",
    to,
    type: "image",
    image: { link: imageUrl, caption },
  }
}

export function buildDocumentMessage(to: string, documentUrl: string, filename: string, caption?: string): WhatsAppOutbound {
  return {
    messaging_product: "whatsapp",
    to,
    type: "document",
    document: { link: documentUrl, filename, caption },
  }
}

export function buildAudioMessage(to: string, audioUrl: string): WhatsAppOutbound {
  return {
    messaging_product: "whatsapp",
    to,
    type: "audio",
    audio: { link: audioUrl },
  }
}

export function buildButtonMessage(
  to: string,
  body: string,
  buttons: { id: string; title: string }[],
  header?: string,
  footer?: string,
): WhatsAppOutbound {
  return {
    messaging_product: "whatsapp",
    to,
    type: "interactive",
    interactive: {
      type: "button",
      header: header ? { type: "text", text: header } : undefined,
      body: { text: body },
      footer: footer ? { text: footer } : undefined,
      action: {
        buttons: buttons.slice(0, 3).map((b) => ({
          type: "reply" as const,
          reply: { id: b.id, title: b.title.slice(0, 20) },
        })),
      },
    },
  }
}

export function buildListMessage(
  to: string,
  body: string,
  buttonText: string,
  title: string,
  sections: { title: string; rows: { id: string; title: string; description?: string }[] }[],
): WhatsAppOutbound {
  return {
    messaging_product: "whatsapp",
    to,
    type: "interactive",
    interactive: {
      type: "list",
      header: { type: "text", text: title },
      body: { text: body },
      action: {
        button: buttonText.slice(0, 20),
        sections: sections.map((s) => ({
          title: s.title.slice(0, 24),
          rows: s.rows.slice(0, 10).map((r) => ({
            id: r.id.slice(0, 200),
            title: r.title.slice(0, 24),
            description: r.description?.slice(0, 72),
          })),
        })),
      },
    },
  }
}

export function buildCarouselMessage(
  to: string,
  body: string,
  cards: WhatsAppCarouselCard[],
): WhatsAppOutbound {
  return {
    messaging_product: "whatsapp",
    to,
    type: "interactive",
    interactive: {
      type: "carousel",
      body: { text: body.slice(0, 1024) },
      action: {
        cards: cards.slice(0, 10).map((card) => ({
          header: card.header,
          body: { text: card.body.text.slice(0, 1024) },
          footer: card.footer,
          buttons: card.buttons.slice(0, 2).map((btn) => {
            if (btn.type === "reply") {
              return { type: "reply" as const, title: btn.title.slice(0, 25), id: btn.id || btn.title }
            }
            if (btn.type === "url") {
              return { type: "url" as const, title: btn.title.slice(0, 25), url: btn.url || "" }
            }
            if (btn.type === "phone_number") {
              return { type: "phone_number" as const, title: btn.title.slice(0, 25), phone_number: btn.phone_number || "" }
            }
            return { type: "cta" as const, title: btn.title.slice(0, 25), id: btn.id || "" }
          }),
        })),
      },
    },
  }
}

export function buildLocationRequestMessage(to: string, body: string): WhatsAppOutbound {
  return {
    messaging_product: "whatsapp",
    to,
    type: "interactive",
    interactive: {
      type: "location_request",
      body: { text: body },
      action: {},
    },
  }
}
