// ─── WhatsApp Template Definitions ─────────────────────────────────────────
//
// Pre-approved WhatsApp template definitions for order/payment/alert
// notifications. Each template includes:
//   - name: the template name registered in WhatsApp Manager
//   - category: authentication | marketing | utility (Meta requirement)
//   - language: the language code (en_US, en, hi)
//   - components: header (image/text), body (text params), footer, buttons
//
// In production, these templates must be pre-registered in WhatsApp Manager
// (Meta Business Suite → WhatsApp Manager → Message Templates). Meta reviews
// each template (minutes to hours).
//
// In dev mode, the sendTemplateMessage function logs the message structure
// instead of sending, so we can verify the template is correctly composed.

export interface TemplateComponent {
  type: "header" | "body" | "footer" | "button"
  // header: { format: "IMAGE" | "TEXT", text? | image? }
  // body: { text: string, params: string[] } — params are {{1}}, {{2}}, etc.
  // footer: { text: string }
  // button: { type: "QUICK_REPLY" | "URL" | "PHONE_NUMBER", text: string, param? }
  format?: string
  text?: string
  parameters?: string[] // for body: the actual values for {{1}}, {{2}}, etc.
  buttonType?: string
  url?: string
}

export interface TemplateDefinition {
  name: string
  category: "authentication" | "marketing" | "utility"
  language: string // en_US, en, hi
  components: TemplateComponent[]
}

// ─── Order Confirmation (utility) ──────────────────────────────────────────
export const ORDER_CONFIRMATION_TEMPLATE: TemplateDefinition = {
  name: "order_confirmation",
  category: "utility",
  language: "en_US",
  components: [
    {
      type: "header",
      format: "IMAGE",
    },
    {
      type: "body",
      text: "Your order {{1}} for ₹{{2}} has been confirmed at {{3}}. We'll notify you when it's ready!",
      parameters: ["order_number", "amount", "shop_name"],
    },
    {
      type: "footer",
      text: "MindStack AI — Powered Commerce",
    },
    {
      type: "button",
      buttonType: "URL",
      text: "View Invoice",
    },
  ],
}

// ─── Payment Received (utility) ────────────────────────────────────────────
export const PAYMENT_RECEIVED_TEMPLATE: TemplateDefinition = {
  name: "payment_received",
  category: "utility",
  language: "en_US",
  components: [
    {
      type: "body",
      text: "Payment of ₹{{1}} received for {{2}}. Thank you! 🙏\n\nYour order is now confirmed.",
      parameters: ["amount", "invoice_number"],
    },
    {
      type: "footer",
      text: "Powered by MindStack AI",
    },
  ],
}

// ─── Delivery Update (utility) ──────────────────────────────────────────────
export const DELIVERY_UPDATE_TEMPLATE: TemplateDefinition = {
  name: "delivery_update",
  category: "utility",
  language: "en_US",
  components: [
    {
      type: "body",
      text: "Your order {{1}} is {{2}}. Expected delivery: {{3}}.",
      parameters: ["order_number", "status", "eta"],
    },
    {
      type: "footer",
      text: "Track your order anytime",
    },
  ],
}

// ─── Low Stock Alert (utility) ─────────────────────────────────────────────
export const LOW_STOCK_ALERT_TEMPLATE: TemplateDefinition = {
  name: "low_stock_alert",
  category: "utility",
  language: "en_US",
  components: [
    {
      type: "body",
      text: "⚠️ {{1}} is running low. Only {{2}} left in stock at your store.",
      parameters: ["product_name", "quantity"],
    },
    {
      type: "footer",
      text: "Restock soon to avoid stockouts",
    },
  ],
}

// ─── Weekly Offer (marketing) ─────────────────────────────────────────────
export const WEEKLY_OFFER_TEMPLATE: TemplateDefinition = {
  name: "weekly_offer",
  category: "marketing",
  language: "en_US",
  components: [
    {
      type: "header",
      format: "IMAGE",
    },
    {
      type: "body",
      text: "🎉 This week at {{1}}: {{2}}\n\nOrder now on WhatsApp or visit our store!",
      parameters: ["shop_name", "offer_details"],
    },
    {
      type: "footer",
      text: "Reply STOP to unsubscribe",
    },
    {
      type: "button",
      buttonType: "QUICK_REPLY",
      text: "Order Now",
    },
  ],
}

// ─── All templates (for validation + registration) ──────────────────────────
export const ALL_TEMPLATES: TemplateDefinition[] = [
  ORDER_CONFIRMATION_TEMPLATE,
  PAYMENT_RECEIVED_TEMPLATE,
  DELIVERY_UPDATE_TEMPLATE,
  LOW_STOCK_ALERT_TEMPLATE,
  WEEKLY_OFFER_TEMPLATE,
]

// ─── Helper: build a template message payload for the WhatsApp API ──────────
export function buildTemplatePayload(
  template: TemplateDefinition,
  params: Record<string, string>,
  headerImageUrl?: string,
): any {
  const components: any[] = []

  // Build header component (if the template has a header)
  const headerComponent = template.components.find((c) => c.type === "header")
  if (headerComponent) {
    if (headerComponent.format === "IMAGE" && headerImageUrl) {
      components.push({
        type: "header",
        parameters: [{ type: "image", image: { link: headerImageUrl } }],
      })
    } else if (headerComponent.format === "TEXT" && headerComponent.text) {
      // Header text template (no params in header typically)
      components.push({ type: "header", parameters: [{ type: "text", text: headerComponent.text }] })
    }
  }

  // Build body component
  const bodyComponent = template.components.find((c) => c.type === "body")
  if (bodyComponent && bodyComponent.parameters) {
    const bodyParams = bodyComponent.parameters.map((paramName) => ({
      type: "text",
      text: params[paramName] || "",
    }))
    components.push({ type: "body", parameters: bodyParams })
  }

  // Build button components (if any)
  const buttonComponents = template.components.filter((c) => c.type === "button")
  for (const btn of buttonComponents) {
    if (btn.buttonType === "URL" && btn.text) {
      // URL button — the param is the URL suffix
      components.push({
        type: "button",
        sub_type: "url",
        index: buttonComponents.indexOf(btn),
        parameters: [{ type: "text", text: params.url_suffix || "" }],
      })
    } else if (btn.buttonType === "QUICK_REPLY") {
      // Quick reply — no params needed, the button text is pre-set in the template
      // The index maps to the button's position in the template
      components.push({
        type: "button",
        sub_type: "quick_reply",
        index: buttonComponents.indexOf(btn),
        parameters: [{ type: "payload", payload: btn.text }],
      })
    }
  }

  return {
    name: template.name,
    language: { code: template.language },
    components,
  }
}
