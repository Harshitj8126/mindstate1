import { NextRequest } from "next/server"
import { z } from "zod"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import {
  sendMessage,
  sendImage,
  sendDocument,
  sendAudio,
  sendButtons,
  sendList,
  sendCarousel,
  WHATSAPP_DEV_MODE,
  type WhatsAppCarouselCard,
} from "@/lib/whatsapp-service"
import { db } from "@/lib/db"

// ─── POST /api/v1/whatsapp/send ──────────────────────────────────────────────
// Admin endpoint for the dashboard to send WhatsApp messages to a customer.
// Supports all message types: text, image, document, buttons, carousel, list.
// Auth required — uses the same `getAuthContext` flow as all other dashboard
// endpoints. Unauthenticated requests return 401.
//
// Body shape (all variants require `phoneNumber`):
//   { phoneNumber: "919876543210", type: "text",      message: "Hello" }
//   { phoneNumber, type: "image",     mediaUrl, caption? }
//   { phoneNumber, type: "document",  mediaUrl, filename, caption? }
//   { phoneNumber, type: "audio",     mediaUrl }
//   { phoneNumber, type: "buttons",   message, buttons: [{id, title}], header?, footer? }
//   { phoneNumber, type: "carousel",  message, cards: WhatsAppCarouselCard[] }
//   { phoneNumber, type: "list",      message, buttonText, title, sections: [{title, rows:[{id,title,description?}]}] }
//
// If `type` is omitted, defaults to "text" (and the body's `message` field is sent).
//
// In dev mode (no Meta token configured), the call returns success with a mock
// message ID so the dashboard can be developed without a real WhatsApp number.
//
// Cited from: docs/RESEARCH-CHATBOT-ARCHITECTURE.md §7 Phase 3 Day 6-9
// (inbound multimodal + dashboard integration).

const buttonSchema = z.object({
  id: z.string().min(1).max(256),
  title: z.string().min(1).max(25),
})

const listRowSchema = z.object({
  id: z.string().min(1).max(256),
  title: z.string().min(1).max(24),
  description: z.string().max(72).optional(),
})

const listSectionSchema = z.object({
  title: z.string().min(1).max(24),
  rows: z.array(listRowSchema).min(1).max(10),
})

const cardButtonSchema = z.object({
  type: z.enum(["reply", "url", "phone_number", "cta"]),
  title: z.string().min(1).max(25),
  id: z.string().optional(),
  url: z.string().optional(),
  phone_number: z.string().optional(),
  cta: z
    .object({
      type: z.enum(["copy_code", "url"]),
      payload: z.string(),
    })
    .optional(),
})

const carouselCardSchema = z.object({
  header: z
    .object({
      type: z.enum(["image", "video"]),
      image: z.object({ link: z.string().url() }).optional(),
      video: z.object({ link: z.string().url() }).optional(),
    })
    .optional(),
  body: z.string().min(1).max(1024),
  footer: z.string().max(60).optional(),
  buttons: z.array(cardButtonSchema).min(1).max(2),
})

const sendSchema = z
  .object({
    phoneNumber: z
      .string()
      .min(4)
      .max(20)
      .regex(/^[0-9+\-\s]+$/, "phoneNumber must contain only digits (and optional + or spaces)"),
    type: z
      .enum(["text", "image", "document", "audio", "buttons", "carousel", "list"])
      .default("text"),
    // text + buttons + carousel + list all use `message` as the body text
    message: z.string().max(4096).optional(),
    // image + document + audio use `mediaUrl`
    mediaUrl: z.string().url().optional(),
    caption: z.string().max(4096).optional(),
    filename: z.string().max(255).optional(),
    // image header text for buttons messages
    header: z.string().max(60).optional(),
    footer: z.string().max(60).optional(),
    // buttons
    buttons: z.array(buttonSchema).min(1).max(3).optional(),
    // carousel
    cards: z.array(carouselCardSchema).min(1).max(10).optional(),
    // list
    buttonText: z.string().max(20).optional(),
    title: z.string().max(60).optional(),
    sections: z.array(listSectionSchema).min(1).max(1).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.type === "text" && !data.message) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["message"],
        message: "Text messages require a `message` field",
      })
    }
    if ((data.type === "image" || data.type === "document" || data.type === "audio") && !data.mediaUrl) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["mediaUrl"],
        message: `${data.type} messages require a \`mediaUrl\` field`,
      })
    }
    if (data.type === "document" && !data.filename) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["filename"],
        message: "Document messages require a `filename` field",
      })
    }
    if (data.type === "buttons" && (!data.message || !data.buttons || data.buttons.length === 0)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["buttons"],
        message: "Button messages require both `message` and `buttons`",
      })
    }
    if (data.type === "carousel" && (!data.message || !data.cards || data.cards.length === 0)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["cards"],
        message: "Carousel messages require both `message` and `cards`",
      })
    }
    if (
      data.type === "list" &&
      (!data.message || !data.buttonText || !data.title || !data.sections || data.sections.length === 0)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["sections"],
        message: "List messages require `message`, `buttonText`, `title`, and `sections`",
      })
    }
  })

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const body = await req.json().catch(() => ({}))
  const parsed = sendSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(
      parsed.error.issues[0]?.message || "Invalid input",
      422,
    )
  }
  const d = parsed.data

  // Resolve the tenant's active chatbot (for analytics logging)
  const chatbot = await db.chatbot.findFirst({
    where: { tenantId: ctx.tenant.id, isActive: true },
    select: { id: true },
  })

  let result: Awaited<ReturnType<typeof sendMessage>>

  try {
    switch (d.type) {
      case "text":
        result = await sendMessage(d.phoneNumber, d.message || "", chatbot?.id)
        break
      case "image":
        result = await sendImage(d.phoneNumber, d.mediaUrl!, d.caption, chatbot?.id)
        break
      case "document":
        result = await sendDocument(
          d.phoneNumber,
          d.mediaUrl!,
          d.filename!,
          d.caption,
          chatbot?.id,
        )
        break
      case "audio":
        result = await sendAudio(d.phoneNumber, d.mediaUrl!, chatbot?.id)
        break
      case "buttons":
        result = await sendButtons(
          d.phoneNumber,
          d.message!,
          d.buttons!.map((b) => ({ id: b.id, title: b.title })),
          d.header,
          d.footer,
          chatbot?.id,
        )
        break
      case "carousel":
        result = await sendCarousel(
          d.phoneNumber,
          d.message!,
          (d.cards || []).map((c: any) => ({
            header: c.image ? { type: "image" as const, image: { link: c.image } } : undefined,
            body: { text: c.body || c.title || "" },
            footer: c.footer,
            buttons: (c.buttons || []).map((b: any) => ({ type: b.type || "reply", title: b.title || "", id: b.id, url: b.url, phone_number: b.phone_number })),
          })),
          chatbot?.id,
        )
        break
      case "list":
        result = await sendList(
          d.phoneNumber,
          d.message!,
          d.buttonText!,
          d.title!,
          d.sections!,
          chatbot?.id,
        )
        break
      default:
        // Unreachable — zod enum rejects unknown types.
        return errorResponse(`Unsupported message type: ${(d as { type: string }).type}`, 422)
    }
  } catch (e: any) {
    console.error("[whatsapp/send] failed:", e)
    return json(
      { success: false, error: e?.message || String(e) },
      500,
    )
  }

  // Log the outbound send as an analytics event (so the dashboard shows it).
  logEvent({
    tenantId: ctx.tenant.id,
    chatbotId: chatbot?.id,
    eventType: "whatsapp_message_sent",
    properties: {
      recipient: d.phoneNumber,
      type: d.type,
      direction: "outbound",
      source: "dashboard",
      success: result.success,
      messageId: result.messageId,
    },
  }).catch(() => {})

  return json({
    success: result.success,
    messageId: result.messageId,
    recipient: result.recipient,
    type: d.type,
    dev: WHATSAPP_DEV_MODE,
    error: result.error,
  }, result.success ? 200 : 502)
}

// ─── Self-describe endpoint (handy for the dashboard to probe capabilities) ──
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  return json({
    service: "whatsapp-cloud-api-send",
    dev: WHATSAPP_DEV_MODE,
    supportedTypes: ["text", "image", "document", "audio", "buttons", "carousel", "list"],
    limits: {
      textBody: 4096,
      mediaSizeMb: 16,
      buttonsPerMessage: 3,
      carouselCards: 10,
      carouselButtonsPerCard: 2,
      listRows: 10,
    },
  })
}
