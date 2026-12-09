// scripts/seed-capability-map.ts
//
// Phase E1 + E3 — populate the `CopilotTool` Prisma table with:
//   1. The 31 legacy tools (from src/lib/tool-registry.ts)
//   2. The 2 terminal tools (finish, ask_user)
//   3. The new Phase E3 vertical tools (asset-promotion, salon, msme,
//      coaching, agency, broadcast, campaign, inbox, ticket, invoice,
//      customer, report, frontend.navigate) — each with a proper slug,
//      description, inputSchema, examples, successCheck, rbacRoles.
//
// Run via: `bun run db:seed:capability-map`
//
// This script is IDEMPOTENT — running it multiple times upserts the rows
// instead of duplicating them. The `slug` column has a unique constraint.
//
// See: backups/AI-COPILOT-ENTERPRISE-20261007/MASTER-PROMPT.md (Phase E1 + E3)

import { db } from "../src/lib/db"
import {
  getToolsForIndustry as getLegacyToolsForIndustry,
  getRegisteredTool as getLegacyRegisteredTool,
  type ToolDefinition,
} from "../src/lib/tool-registry"

// ─── Terminal tool definitions ────────────────────────────────────────────

const TERMINAL_TOOLS: any[] = [
  {
    slug: "finish",
    name: "finish",
    description:
      "Signal that the task is complete. Call this when you have accomplished the user's request and have nothing else to do. Pass a concise summary of what was done (1-2 sentences) and whether the task is fully complete.",
    vertical: null,
    inputSchema: JSON.stringify({
      type: "object",
      properties: {
        task_complete: { type: "boolean", description: "true if the user's request was fully accomplished, false if partially done" },
        summary: { type: "string", description: "1-2 sentence summary of what was done, in the user's language" },
      },
      required: ["task_complete", "summary"],
      additionalProperties: false,
    }),
    outputSchema: null,
    preconditions: null,
    handlerRef: "terminal:finish",
    method: "terminal",
    path: null,
    destructive: false,
    requiresConfirmation: false,
    examples: JSON.stringify([
      { input: { task_complete: true, summary: "Created an ASSET promotion '5% Off' for 1247 followers and sent it. Status: approved." } },
    ]),
    successCheck: null,
    costEstimate: 0,
    enabled: true,
    rbacRoles: null,
  },
  {
    slug: "ask_user",
    name: "ask_user",
    description:
      "Ask the user a clarifying question. Call this when you are missing a required argument you cannot derive, or when the user's intent is ambiguous. Pass a single clear question and an array of 2-5 concrete options the user can pick from. NEVER call this more than 3 times in a row for the same goal — after 3 asks, escalate.",
    vertical: null,
    inputSchema: JSON.stringify({
      type: "object",
      properties: {
        question: { type: "string", description: "A single clear clarifying question, in the user's language" },
        options: {
          type: "array",
          description: "2-5 concrete options the user can pick from",
          items: { type: "string" },
        },
      },
      required: ["question"],
      additionalProperties: false,
    }),
    outputSchema: null,
    preconditions: null,
    handlerRef: "terminal:ask_user",
    method: "terminal",
    path: null,
    destructive: false,
    requiresConfirmation: false,
    examples: JSON.stringify([
      { input: { question: "Which audience should the promotion target?", options: ["Followers", "Past inquirers", "Combined"] } },
    ]),
    successCheck: null,
    costEstimate: 0,
    enabled: true,
    rbacRoles: null,
  },
]

// ─── Phase E3 vertical tool definitions ──────────────────────────────────
//
// Each tool has:
//   slug             — unique, kebab-case (e.g. "asset-promotion.create")
//   name             — human-readable
//   description      — LLM-facing, written to steer selection
//   vertical         — restaurant|retail|salon|...|coaching|null (cross-vertical)
//   inputSchema      — JSON Schema (strict)
//   handlerRef       — "service:<path>" (mapped in tool-handlers.ts)
//   destructive      — true if it modifies state
//   requiresConfirmation — true if S4 must pause
//   examples        — few-shot JSON array
//   successCheck    — JSON predicate (Phase E3+: used by the reflector)
//   rbacRoles       — CSV of allowed roles, null = everyone

const PHASE_E3_TOOLS: any[] = [
  // ═══ Asset Promotion (8 tools) ═══
  {
    slug: "asset-promotion.list_audiences",
    name: "List ASSET promotion audiences",
    description: "List the available audiences for an ASSET promotion: followers, past_inquirers, combined sizes + monthly send limit/used/remaining. Call this BEFORE creating a promotion to know how many people you can reach.",
    vertical: null, // cross-vertical — any tenant with an AssetStorefront
    inputSchema: JSON.stringify({ type: "object", properties: {}, additionalProperties: false }),
    handlerRef: "service:asset-promotion/list_audiences",
    method: "service",
    destructive: false,
    requiresConfirmation: false,
    examples: JSON.stringify([{ input: {}, output: { followers: 1247, pastInquirers: 89, combined: 1336, monthlySendLimit: 5000, monthlySendsUsed: 200, monthlySendsRemaining: 4800 } }]),
    rbacRoles: "owner",
  },
  {
    slug: "asset-promotion.estimate_audience",
    name: "Estimate ASSET promotion audience size + cost",
    description: "Estimate the audience size + cost for a TARGETED (paid) ASSET promotion. Pass audienceCriteria (city, categories, recencyDays, excludeFollowers, etc.). Returns the audience size, cost breakdown, wallet balance, and additional payment needed.",
    vertical: null,
    inputSchema: JSON.stringify({
      type: "object",
      properties: {
        city: { type: "string", description: "City to target (optional)" },
        categories: { type: "array", items: { type: "string" }, description: "Business categories to target (max 20)" },
        recencyDays: { type: "number", description: "Only include consumers active in the last N days (1-365)" },
        excludeFollowers: { type: "boolean", description: "Exclude existing followers" },
        excludeInquirers: { type: "boolean", description: "Exclude past inquirers" },
        excludeRecentClicks: { type: "boolean", description: "Exclude consumers who clicked recently" },
      },
      additionalProperties: false,
    }),
    handlerRef: "service:asset-promotion/estimate_audience",
    method: "service",
    destructive: false,
    requiresConfirmation: false,
    examples: JSON.stringify([{ input: { city: "Mumbai", recencyDays: 30 }, output: { audienceSize: 5400, costEstimate: { totalPaise: 54000, totalInr: "₹540" } } }]),
    rbacRoles: "owner",
  },
  {
    slug: "asset-promotion.list_templates",
    name: "List ASSET promotion templates",
    description: "List the prebuilt promotion templates (reorder_nudge, win_back, window_nudge, flash_deal, social_proof, festival_event) — each with suggested title/body/ctaType. Use these as a starting point.",
    vertical: null,
    inputSchema: JSON.stringify({ type: "object", properties: {}, additionalProperties: false }),
    handlerRef: "service:asset-promotion/list_templates",
    method: "service",
    destructive: false,
    requiresConfirmation: false,
    examples: JSON.stringify([{ input: {}, output: { templates: [{ key: "flash_deal", title: "Flash Deal!", body: "Today only: ..." }] } }]),
    rbacRoles: "owner",
  },
  {
    slug: "asset-promotion.wallet_balance",
    name: "Get ASSET promotion wallet balance",
    description: "Get the current wallet balance + recent transactions for ASSET promotions. Call this before creating a paid (targeted/lookalike/ab_test) promotion to check if the tenant has enough balance.",
    vertical: null,
    inputSchema: JSON.stringify({ type: "object", properties: {}, additionalProperties: false }),
    handlerRef: "service:asset-promotion/wallet_balance",
    method: "service",
    destructive: false,
    requiresConfirmation: false,
    examples: JSON.stringify([{ input: {}, output: { wallet: { balancePaise: 100000, balanceInr: "₹1,000" } } }]),
    rbacRoles: "owner",
  },
  {
    slug: "asset-promotion.create",
    name: "Create an ASSET promotion",
    description: "Create an ASSET promotion (offer/footfall/listing_spotlight/event) targeting followers/past_inquirers/combined (free) or targeted/lookalike/ab_test (paid). For a 5%-discount offer promotion, use objective='offer', audienceType='followers', ctaType='view_offer'. Requires a published storefront.",
    vertical: null,
    inputSchema: JSON.stringify({
      type: "object",
      properties: {
        title: { type: "string", description: "Promotion title (1-50 chars). e.g. '5% Off Your Next Visit'" },
        body: { type: "string", description: "Promotion body (1-150 chars). e.g. 'Show this notification at the counter for 5% off. Valid till Friday.'" },
        audienceType: { type: "string", enum: ["followers", "past_inquirers", "combined", "targeted", "lookalike", "ab_test"], description: "Audience type. followers/past_inquirers/combined are free; targeted/lookalike/ab_test are paid." },
        objective: { type: "string", enum: ["footfall", "offer", "listing_spotlight", "event"], description: "Promotion objective. Use 'offer' for discount promotions." },
        ctaType: { type: "string", enum: ["visit_storefront", "order_whatsapp", "call_now", "view_offer"], description: "Call-to-action type. Use 'view_offer' for discount promotions." },
        imageUrl: { type: "string", description: "Image URL (required for paid audiences, optional for free)" },
        audienceCriteria: { type: "object", description: "For audienceType='targeted': { city?, categories?, recencyDays?, excludeFollowers?, excludeInquirers?, excludeRecentClicks? }" },
        scheduledAt: { type: "string", description: "ISO datetime to schedule the promotion (optional — omit to send now)" },
      },
      required: ["title", "body", "audienceType"],
      additionalProperties: false,
    }),
    handlerRef: "service:asset-promotion/create",
    method: "service",
    destructive: true,
    requiresConfirmation: true,
    examples: JSON.stringify([
      {
        input: { title: "5% Off Your Next Visit", body: "Show this notification at the counter for 5% off. Valid till Friday.", audienceType: "followers", objective: "offer", ctaType: "view_offer" },
        output: { promotion: { id: "promo_123", status: "approved", audienceSize: 1247, costPaise: 0 } },
      },
    ]),
    successCheck: JSON.stringify({ path: "data.promotion.status", in: ["approved", "pending_review", "draft"] }),
    rbacRoles: "owner",
  },
  {
    slug: "asset-promotion.send",
    name: "Send an ASSET promotion",
    description: "Send a draft or approved ASSET promotion immediately. The promotion must be in 'approved' or 'draft' status (not 'sent' or 'cancelled'). Returns the send result (sent/failed/capped/optedOut counts).",
    vertical: null,
    inputSchema: JSON.stringify({
      type: "object",
      properties: {
        promotionId: { type: "string", description: "The ID of the promotion to send" },
      },
      required: ["promotionId"],
      additionalProperties: false,
    }),
    handlerRef: "service:asset-promotion/send",
    method: "service",
    destructive: true,
    requiresConfirmation: true,
    examples: JSON.stringify([{ input: { promotionId: "promo_123" }, output: { sendResult: { sent: 1240, failed: 7, capped: 0, optedOut: 0 } } }]),
    successCheck: JSON.stringify({ path: "data.sendResult.sent", gte: 0 }),
    rbacRoles: "owner",
  },
  {
    slug: "asset-promotion.cancel",
    name: "Cancel an ASSET promotion",
    description: "Cancel an ASSET promotion. The promotion must NOT be in 'sent' status (sent promotions cannot be cancelled). For paid promotions, the wallet is refunded automatically.",
    vertical: null,
    inputSchema: JSON.stringify({
      type: "object",
      properties: {
        promotionId: { type: "string", description: "The ID of the promotion to cancel" },
      },
      required: ["promotionId"],
      additionalProperties: false,
    }),
    handlerRef: "service:asset-promotion/cancel",
    method: "service",
    destructive: true,
    requiresConfirmation: true,
    examples: JSON.stringify([{ input: { promotionId: "promo_123" }, output: { status: "cancelled" } }]),
    successCheck: JSON.stringify({ path: "data.status", equals: "cancelled" }),
    rbacRoles: "owner",
  },
  {
    slug: "asset-promotion.topup_wallet",
    name: "Top up the ASSET promotion wallet",
    description: "Initiate a wallet top-up for ASSET promotions. Pass amountPaise (min ₹500 = 50000 paise, max ₹1,00,000). Returns a purchaseId — the user completes the payment via the Asset Promote tab → Wallet.",
    vertical: null,
    inputSchema: JSON.stringify({
      type: "object",
      properties: {
        amountPaise: { type: "number", description: "Top-up amount in paise (1 INR = 100 paise). Min 50000 (₹500), max 10000000 (₹1,00,000)." },
      },
      required: ["amountPaise"],
      additionalProperties: false,
    }),
    handlerRef: "service:asset-promotion/topup_wallet",
    method: "service",
    destructive: true,
    requiresConfirmation: true,
    examples: JSON.stringify([{ input: { amountPaise: 50000 }, output: { purchaseId: "pur_123", amountPaise: 50000 } }]),
    successCheck: JSON.stringify({ path: "data.purchaseId", notEquals: null }),
    rbacRoles: "owner",
  },

  // ═══ Broadcasts + Campaigns (5 tools) ═══
  {
    slug: "broadcast.create",
    name: "Create a WhatsApp broadcast",
    description: "Create a WhatsApp broadcast message to a segment of customers. The broadcast can be sent now or scheduled. Returns the broadcast + recipient count.",
    vertical: null,
    inputSchema: JSON.stringify({
      type: "object",
      properties: {
        name: { type: "string", description: "Broadcast name (1-120 chars)" },
        message: { type: "string", description: "Broadcast message body (1-5000 chars)" },
        audienceType: { type: "string", description: "Audience segment: 'all' (default), or a custom segment name" },
        audienceFilter: { type: "object", description: "Optional filter object (e.g. { city: 'Mumbai' })" },
        scheduledAt: { type: "string", description: "ISO datetime to schedule the broadcast (optional)" },
        connectedChannelId: { type: "string", description: "Connected channel ID to send via (optional)" },
      },
      required: ["name", "message"],
      additionalProperties: false,
    }),
    handlerRef: "service:broadcast/create",
    method: "service",
    destructive: true,
    requiresConfirmation: true,
    examples: JSON.stringify([{ input: { name: "Diwali Greeting", message: "Wishing you a bright Diwali! 🪔", audienceType: "all" }, output: { recipientCount: 540 } }]),
    rbacRoles: "owner",
  },
  {
    slug: "broadcast.send",
    name: "Send a broadcast now",
    description: "Send a broadcast immediately (instead of waiting for the scheduled time). The broadcast must be in 'approved' status.",
    vertical: null,
    inputSchema: JSON.stringify({
      type: "object",
      properties: { broadcastId: { type: "string", description: "The ID of the broadcast to send" } },
      required: ["broadcastId"],
      additionalProperties: false,
    }),
    handlerRef: "service:broadcast/send",
    method: "service",
    destructive: true,
    requiresConfirmation: true,
    examples: JSON.stringify([{ input: { broadcastId: "bc_123" }, output: { sent: 530, failed: 10, total: 540 } }]),
    rbacRoles: "owner",
  },
  {
    slug: "campaign.create",
    name: "Create a multi-step campaign sequence",
    description: "Create a multi-step WhatsApp/SMS campaign sequence. Each step has a delayHours + messageTemplate + channel. Status defaults to 'draft' — call campaign.pause or campaign.activate to control execution.",
    vertical: null,
    inputSchema: JSON.stringify({
      type: "object",
      properties: {
        name: { type: "string", description: "Campaign name (1-120 chars)" },
        description: { type: "string", description: "Campaign description (optional, max 500 chars)" },
        status: { type: "string", enum: ["draft", "active"], description: "Initial status (default 'draft')" },
        steps: { type: "array", items: { type: "object", properties: { stepNumber: { type: "number" }, delayHours: { type: "number" }, messageTemplate: { type: "string" }, channel: { type: "string", enum: ["whatsapp", "sms", "widget"] } } }, description: "1-20 campaign steps" },
      },
      required: ["name", "steps"],
      additionalProperties: false,
    }),
    handlerRef: "service:campaign/create",
    method: "service",
    destructive: true,
    requiresConfirmation: true,
    examples: JSON.stringify([{ input: { name: "Win-back sequence", steps: [{ stepNumber: 1, delayHours: 0, messageTemplate: "We miss you! Here's 10% off...", channel: "whatsapp" }] } }]),
    rbacRoles: "owner",
  },
  {
    slug: "campaign.enroll",
    name: "Enroll a customer in a campaign",
    description: "Enroll a single customer in a campaign sequence by phone number or customerId. The customer will start receiving the campaign's step sequence.",
    vertical: null,
    inputSchema: JSON.stringify({
      type: "object",
      properties: {
        campaignId: { type: "string", description: "The campaign ID to enroll in" },
        customerPhone: { type: "string", description: "Customer phone (required if customerId not given)" },
        customerId: { type: "string", description: "Customer ID (required if phone not given)" },
        customerName: { type: "string", description: "Customer name (optional)" },
      },
      required: ["campaignId"],
      additionalProperties: false,
    }),
    handlerRef: "service:campaign/enroll",
    method: "service",
    destructive: true,
    requiresConfirmation: true,
    examples: JSON.stringify([{ input: { campaignId: "camp_123", customerPhone: "+919876543210" }, output: { enrollment: { id: "enr_1", status: "active" } } }]),
    rbacRoles: "owner",
  },
  {
    slug: "campaign.pause",
    name: "Pause a campaign",
    description: "Pause a campaign sequence. All enrolled customers stop progressing through the steps until the campaign is re-activated.",
    vertical: null,
    inputSchema: JSON.stringify({
      type: "object",
      properties: { campaignId: { type: "string", description: "The campaign ID to pause" } },
      required: ["campaignId"],
      additionalProperties: false,
    }),
    handlerRef: "service:campaign/pause",
    method: "service",
    destructive: true,
    requiresConfirmation: true,
    examples: JSON.stringify([{ input: { campaignId: "camp_123" }, output: { campaign: { status: "paused" } } }]),
    rbacRoles: "owner",
  },

  // ═══ Inbox + Tickets (4 tools) ═══
  {
    slug: "inbox.reply",
    name: "Reply to a conversation",
    description: "Send a reply message in a customer conversation. The reply is sent via the conversation's channel (WhatsApp/Instagram/Website).",
    vertical: null,
    inputSchema: JSON.stringify({
      type: "object",
      properties: {
        conversationId: { type: "string", description: "The conversation ID to reply in" },
        content: { type: "string", description: "The reply message text" },
        mediaUrl: { type: "string", description: "Optional media URL (image/document)" },
      },
      required: ["conversationId", "content"],
      additionalProperties: false,
    }),
    handlerRef: "service:inbox/reply",
    method: "service",
    destructive: true,
    requiresConfirmation: true,
    examples: JSON.stringify([{ input: { conversationId: "conv_123", content: "Thank you for your inquiry! We'll get back to you shortly." } }]),
    rbacRoles: "owner",
  },
  {
    slug: "ticket.create",
    name: "Create a support ticket",
    description: "Create a helpdesk ticket for a customer issue. Tickets can be assigned to teammates and tracked through to resolution.",
    vertical: null,
    inputSchema: JSON.stringify({
      type: "object",
      properties: {
        title: { type: "string", description: "Ticket title (short summary)" },
        description: { type: "string", description: "Detailed description" },
        priority: { type: "string", enum: ["low", "medium", "high", "urgent"], description: "Priority (default 'medium')" },
        conversationId: { type: "string", description: "Linked conversation ID (optional)" },
      },
      required: ["title"],
      additionalProperties: false,
    }),
    handlerRef: "service:ticket/create",
    method: "service",
    destructive: false,
    requiresConfirmation: false,
    examples: JSON.stringify([{ input: { title: "Customer complaint about late delivery", priority: "high" } }]),
    rbacRoles: "owner",
  },
  {
    slug: "ticket.assign",
    name: "Assign a ticket",
    description: "Assign a support ticket to a teammate by their userId. Pass null as assigneeId to unassign.",
    vertical: null,
    inputSchema: JSON.stringify({
      type: "object",
      properties: {
        ticketId: { type: "string", description: "The ticket ID to assign" },
        assigneeId: { type: "string", description: "The userId of the teammate to assign to" },
      },
      required: ["ticketId", "assigneeId"],
      additionalProperties: false,
    }),
    handlerRef: "service:ticket/assign",
    method: "service",
    destructive: true,
    requiresConfirmation: false,
    examples: JSON.stringify([{ input: { ticketId: "tkt_123", assigneeId: "user_456" } }]),
    rbacRoles: "owner",
  },
  {
    slug: "ticket.close",
    name: "Close a ticket",
    description: "Close a support ticket. The ticket must be in 'open' or 'in_progress' status.",
    vertical: null,
    inputSchema: JSON.stringify({
      type: "object",
      properties: { ticketId: { type: "string", description: "The ticket ID to close" } },
      required: ["ticketId"],
      additionalProperties: false,
    }),
    handlerRef: "service:ticket/close",
    method: "service",
    destructive: true,
    requiresConfirmation: true,
    examples: JSON.stringify([{ input: { ticketId: "tkt_123" }, output: { ticket: { status: "closed" } } }]),
    rbacRoles: "owner",
  },

  // ═══ Salon (7 tools) ═══
  {
    slug: "salon.list_services",
    name: "List salon services",
    description: "List the salon's services (haircut, facial, massage, etc.) with prices and durations.",
    vertical: "salon",
    inputSchema: JSON.stringify({
      type: "object",
      properties: {
        category: { type: "string", description: "Filter by category (optional)" },
        forGender: { type: "string", description: "Filter by gender (optional)" },
      },
      additionalProperties: false,
    }),
    handlerRef: "service:salon/list_services",
    method: "service",
    destructive: false,
    requiresConfirmation: false,
    examples: JSON.stringify([{ input: {}, output: { services: [{ id: "svc_1", name: "Haircut", price: 300, durationMin: 30 }] } }]),
    rbacRoles: "owner,receptionist",
  },
  {
    slug: "salon.list_stylists",
    name: "List salon stylists",
    description: "List the salon's stylists with their specializations and ratings.",
    vertical: "salon",
    inputSchema: JSON.stringify({ type: "object", properties: {}, additionalProperties: false }),
    handlerRef: "service:salon/list_stylists",
    method: "service",
    destructive: false,
    requiresConfirmation: false,
    examples: JSON.stringify([{ input: {}, output: { stylists: [{ id: "st_1", name: "Priya", specialization: "Hair Color", rating: 4.8 }] } }]),
    rbacRoles: "owner,receptionist",
  },
  {
    slug: "salon.check_availability",
    name: "Check salon availability",
    description: "Check available time slots for a salon service on a given date. Returns a list of available slots with stylist info.",
    vertical: "salon",
    inputSchema: JSON.stringify({
      type: "object",
      properties: {
        date: { type: "string", description: "Date in YYYY-MM-DD format" },
        serviceId: { type: "string", description: "Service ID to check availability for" },
        stylistId: { type: "string", description: "Specific stylist ID (optional)" },
      },
      required: ["date", "serviceId"],
      additionalProperties: false,
    }),
    handlerRef: "service:salon/check_availability",
    method: "service",
    destructive: false,
    requiresConfirmation: false,
    examples: JSON.stringify([{ input: { date: "2026-10-15", serviceId: "svc_1" }, output: { slots: [{ startTime: "10:00", isAvailable: true }] } }]),
    rbacRoles: "owner,receptionist",
  },
  {
    slug: "salon.book_appointment",
    name: "Book a salon appointment",
    description: "Book a salon appointment for a customer. Requires customerName, customerPhone, serviceId, scheduledAt (ISO datetime). Returns the booked appointment or a conflict error.",
    vertical: "salon",
    inputSchema: JSON.stringify({
      type: "object",
      properties: {
        customerName: { type: "string", description: "Customer name" },
        customerPhone: { type: "string", description: "Customer phone (min 6 chars)" },
        serviceId: { type: "string", description: "Service ID" },
        scheduledAt: { type: "string", description: "ISO datetime for the appointment" },
        stylistId: { type: "string", description: "Preferred stylist ID (optional)" },
        notes: { type: "string", description: "Booking notes (optional)" },
      },
      required: ["customerName", "customerPhone", "serviceId", "scheduledAt"],
      additionalProperties: false,
    }),
    handlerRef: "service:salon/book_appointment",
    method: "service",
    destructive: true,
    requiresConfirmation: true,
    examples: JSON.stringify([{ input: { customerName: "Anita", customerPhone: "+919876543210", serviceId: "svc_1", scheduledAt: "2026-10-15T10:00:00Z" }, output: { appointment: { id: "apt_1", status: "confirmed" } } }]),
    successCheck: JSON.stringify({ path: "data.appointment.id", notEquals: null }),
    rbacRoles: "owner,receptionist",
  },
  {
    slug: "salon.cancel_appointment",
    name: "Cancel a salon appointment",
    description: "Cancel a salon appointment by ID. The slot becomes available for other customers.",
    vertical: "salon",
    inputSchema: JSON.stringify({
      type: "object",
      properties: {
        appointmentId: { type: "string", description: "The appointment ID to cancel" },
        reason: { type: "string", description: "Cancellation reason (optional)" },
      },
      required: ["appointmentId"],
      additionalProperties: false,
    }),
    handlerRef: "service:salon/cancel_appointment",
    method: "service",
    destructive: true,
    requiresConfirmation: true,
    examples: JSON.stringify([{ input: { appointmentId: "apt_1", reason: "Customer requested cancellation" } }]),
    rbacRoles: "owner,receptionist",
  },
  {
    slug: "salon.add_to_waitlist",
    name: "Add to salon waitlist",
    description: "Add a customer to the salon waitlist for a fully-booked service. When a slot opens up, the customer is notified.",
    vertical: "salon",
    inputSchema: JSON.stringify({
      type: "object",
      properties: {
        customerName: { type: "string", description: "Customer name" },
        customerPhone: { type: "string", description: "Customer phone" },
        serviceId: { type: "string", description: "Service ID" },
        preferredDate: { type: "string", description: "Preferred date (YYYY-MM-DD)" },
        preferredTimeWindow: { type: "string", enum: ["morning", "afternoon", "evening"], description: "Preferred time window (optional)" },
      },
      required: ["customerName", "customerPhone", "serviceId", "preferredDate"],
      additionalProperties: false,
    }),
    handlerRef: "service:salon/add_to_waitlist",
    method: "service",
    destructive: false,
    requiresConfirmation: false,
    examples: JSON.stringify([{ input: { customerName: "Rahul", customerPhone: "+919876543210", serviceId: "svc_1", preferredDate: "2026-10-15" } }]),
    rbacRoles: "owner,receptionist",
  },
  {
    slug: "salon.list_memberships",
    name: "List salon memberships",
    description: "List active salon memberships (loyalty program members).",
    vertical: "salon",
    inputSchema: JSON.stringify({ type: "object", properties: {}, additionalProperties: false }),
    handlerRef: "service:salon/list_memberships",
    method: "service",
    destructive: false,
    requiresConfirmation: false,
    examples: JSON.stringify([{ input: {}, output: { memberships: [{ id: "mem_1", memberName: "Anita", planName: "Gold" }] } }]),
    rbacRoles: "owner,receptionist",
  },

  // ═══ MSME (10 tools) ═══
  {
    slug: "msme.create_product",
    name: "Create an MSME product",
    description: "Create a new product in the MSME catalog. Requires categoryId, name, salePrice. Optional: brand, mrp, hsnCode, gstRate, unitOfMeasure, reorderLevel, etc.",
    vertical: "msme",
    inputSchema: JSON.stringify({
      type: "object",
      properties: {
        categoryId: { type: "string", description: "Category ID" },
        name: { type: "string", description: "Product name" },
        salePrice: { type: "number", description: "Selling price" },
        brand: { type: "string", description: "Brand (optional)" },
        mrp: { type: "number", description: "MRP (optional)" },
        hsnCode: { type: "string", description: "HSN code for GST (optional)" },
        gstRate: { type: "number", description: "GST rate % (optional)" },
        unitOfMeasure: { type: "string", description: "Unit (e.g. 'pcs', 'kg', 'litre')" },
        reorderLevel: { type: "number", description: "Reorder level (optional)" },
      },
      required: ["categoryId", "name", "salePrice"],
      additionalProperties: false,
    }),
    handlerRef: "service:msme/create_product",
    method: "service",
    destructive: true,
    requiresConfirmation: true,
    examples: JSON.stringify([{ input: { categoryId: "cat_1", name: "Steel Rod 10mm", salePrice: 500 } }]),
    rbacRoles: "owner",
  },
  {
    slug: "msme.list_products",
    name: "List MSME products",
    description: "List products in the MSME catalog with optional filters (category, search, brand, tags).",
    vertical: "msme",
    inputSchema: JSON.stringify({
      type: "object",
      properties: {
        categoryId: { type: "string", description: "Filter by category ID (optional)" },
        search: { type: "string", description: "Search query (optional)" },
        page: { type: "number", description: "Page number (default 1)" },
        pageSize: { type: "number", description: "Page size (default 24)" },
      },
      additionalProperties: false,
    }),
    handlerRef: "service:msme/list_products",
    method: "service",
    destructive: false,
    requiresConfirmation: false,
    examples: JSON.stringify([{ input: { search: "steel" }, output: { products: [{ id: "p1", name: "Steel Rod 10mm" }] } }]),
    rbacRoles: "owner",
  },
  {
    slug: "msme.create_work_order",
    name: "Create an MSME work order",
    description: "Create a work order against a BOM (Bill of Materials) to manufacture a planned quantity. Requires bomId, plannedQty, startDate.",
    vertical: "msme",
    inputSchema: JSON.stringify({
      type: "object",
      properties: {
        bomId: { type: "string", description: "BOM ID to manufacture against" },
        plannedQty: { type: "number", description: "Planned quantity to manufacture" },
        startDate: { type: "string", description: "Start date (ISO)" },
        dueDate: { type: "string", description: "Due date (optional, ISO)" },
        branchId: { type: "string", description: "Branch ID (optional)" },
      },
      required: ["bomId", "plannedQty", "startDate"],
      additionalProperties: false,
    }),
    handlerRef: "service:msme/create_work_order",
    method: "service",
    destructive: true,
    requiresConfirmation: true,
    examples: JSON.stringify([{ input: { bomId: "bom_1", plannedQty: 100, startDate: "2026-10-15" } }]),
    rbacRoles: "owner",
  },
  {
    slug: "msme.close_work_order",
    name: "Close an MSME work order",
    description: "Close a completed work order. The work order must be in 'in_progress' status.",
    vertical: "msme",
    inputSchema: JSON.stringify({
      type: "object",
      properties: { workOrderId: { type: "string", description: "The work order ID to close" } },
      required: ["workOrderId"],
      additionalProperties: false,
    }),
    handlerRef: "service:msme/close_work_order",
    method: "service",
    destructive: true,
    requiresConfirmation: true,
    examples: JSON.stringify([{ input: { workOrderId: "wo_1" } }]),
    rbacRoles: "owner",
  },
  {
    slug: "msme.create_project",
    name: "Create an MSME project",
    description: "Create a new project (e.g. a client engagement or internal initiative). Requires customerName, title, totalContractValue, startDate.",
    vertical: "msme",
    inputSchema: JSON.stringify({
      type: "object",
      properties: {
        customerName: { type: "string", description: "Customer name" },
        title: { type: "string", description: "Project title" },
        totalContractValue: { type: "number", description: "Total contract value in INR" },
        startDate: { type: "string", description: "Start date (ISO)" },
        dueDate: { type: "string", description: "Due date (optional, ISO)" },
        scopeDescription: { type: "string", description: "Scope description (optional)" },
      },
      required: ["customerName", "title", "totalContractValue", "startDate"],
      additionalProperties: false,
    }),
    handlerRef: "service:msme/create_project",
    method: "service",
    destructive: true,
    requiresConfirmation: true,
    examples: JSON.stringify([{ input: { customerName: "ABC Corp", title: "Office Renovation", totalContractValue: 500000, startDate: "2026-10-15" } }]),
    rbacRoles: "owner",
  },
  {
    slug: "msme.create_service_request",
    name: "Create an MSME service request",
    description: "Create a service request (e.g. customer complaint, installation request, AMC visit). Requires customerName, title.",
    vertical: "msme",
    inputSchema: JSON.stringify({
      type: "object",
      properties: {
        customerName: { type: "string", description: "Customer name" },
        title: { type: "string", description: "Request title" },
        description: { type: "string", description: "Detailed description (optional)" },
        priority: { type: "string", description: "Priority (low|medium|high|urgent, default medium)" },
      },
      required: ["customerName", "title"],
      additionalProperties: false,
    }),
    handlerRef: "service:msme/create_service_request",
    method: "service",
    destructive: false,
    requiresConfirmation: false,
    examples: JSON.stringify([{ input: { customerName: "ABC Corp", title: "Installation request" } }]),
    rbacRoles: "owner",
  },
  {
    slug: "msme.list_branches",
    name: "List MSME branches",
    description: "List the business's branches (factory, sales_office, godown, warehouse, head_office).",
    vertical: "msme",
    inputSchema: JSON.stringify({
      type: "object",
      properties: { branchType: { type: "string", description: "Filter by branch type (optional)" } },
      additionalProperties: false,
    }),
    handlerRef: "service:msme/list_branches",
    method: "service",
    destructive: false,
    requiresConfirmation: false,
    examples: JSON.stringify([{ input: {}, output: { branches: [{ id: "b1", name: "Main Factory", branchType: "factory" }] } }]),
    rbacRoles: "owner",
  },
  {
    slug: "msme.create_invoice",
    name: "Create a GST invoice",
    description: "Create a GST-compliant invoice (universal). Requires customerName + items[] (each with itemType, name, unitPrice, quantity). Returns the invoice with invoiceNumber + grandTotal.",
    vertical: null,
    inputSchema: JSON.stringify({
      type: "object",
      properties: {
        customerName: { type: "string", description: "Customer name" },
        customerPhone: { type: "string", description: "Customer phone (optional)" },
        items: { type: "array", items: { type: "object", properties: { itemType: { type: "string" }, name: { type: "string" }, unitPrice: { type: "number" }, quantity: { type: "number" } } }, description: "Invoice line items (min 1)" },
        notes: { type: "string", description: "Invoice notes (optional)" },
        paymentStatus: { type: "string", enum: ["unpaid", "partial", "paid"], description: "Payment status (default unpaid)" },
      },
      required: ["customerName", "items"],
      additionalProperties: false,
    }),
    handlerRef: "service:msme/create_invoice",
    method: "service",
    destructive: true,
    requiresConfirmation: true,
    examples: JSON.stringify([{ input: { customerName: "ABC Corp", items: [{ itemType: "service", name: "Consulting", unitPrice: 5000, quantity: 1 }] } }]),
    rbacRoles: "owner",
  },
  {
    slug: "msme.tds_challan_create",
    name: "Create a TDS challan",
    description: "Deduct TDS and create a challan. Requires sectionCode (e.g. '94C'), deducteeName, amountPaid. Returns the challan with challanNumber.",
    vertical: "msme",
    inputSchema: JSON.stringify({
      type: "object",
      properties: {
        sectionCode: { type: "string", description: "TDS section code (e.g. '94C', '94J')" },
        deducteeName: { type: "string", description: "Name of the deductee" },
        amountPaid: { type: "number", description: "Amount paid (TDS is deducted from this)" },
        deducteePan: { type: "string", description: "Deductee PAN (optional)" },
      },
      required: ["sectionCode", "deducteeName", "amountPaid"],
      additionalProperties: false,
    }),
    handlerRef: "service:msme/tds_challan_create",
    method: "service",
    destructive: true,
    requiresConfirmation: true,
    examples: JSON.stringify([{ input: { sectionCode: "94C", deducteeName: "ABC Contractor", amountPaid: 50000 } }]),
    rbacRoles: "owner",
  },
  {
    slug: "msme.mudra_apply",
    name: "Apply for a MUDRA loan",
    description: "Create a MUDRA loan application under Shishu/Kishore/Tarun categories. Requires category, amount, purpose.",
    vertical: "msme",
    inputSchema: JSON.stringify({
      type: "object",
      properties: {
        category: { type: "string", enum: ["shishu", "kishore", "tarun"], description: "MUDRA category (shishu=up to ₹50k, kishore=₹50k-5L, tarun=₹5L-10L)" },
        amount: { type: "number", description: "Loan amount requested" },
        purpose: { type: "string", description: "Purpose of the loan (min 3 chars)" },
      },
      required: ["category", "amount", "purpose"],
      additionalProperties: false,
    }),
    handlerRef: "service:msme/mudra_apply",
    method: "service",
    destructive: false,
    requiresConfirmation: true,
    examples: JSON.stringify([{ input: { category: "shishu", amount: 50000, purpose: "Working capital" } }]),
    rbacRoles: "owner",
  },

  // ═══ Coaching (5 tools) ═══
  {
    slug: "coaching.create_batch",
    name: "Create a coaching batch",
    description: "Create a new batch for a coaching institute. Requires name, course, startDate, timing (e.g. '07:00-10:00').",
    vertical: "coaching",
    inputSchema: JSON.stringify({
      type: "object",
      properties: {
        name: { type: "string", description: "Batch name" },
        course: { type: "string", description: "Course name (e.g. 'JEE Advanced 2027')" },
        startDate: { type: "string", description: "Start date (ISO)" },
        endDate: { type: "string", description: "End date (optional, ISO)" },
        timing: { type: "string", description: "Timing (e.g. '07:00-10:00')" },
        maxStudents: { type: "number", description: "Max students (default 30)" },
        teacherName: { type: "string", description: "Teacher name (optional)" },
      },
      required: ["name", "course", "startDate", "timing"],
      additionalProperties: false,
    }),
    handlerRef: "service:coaching/create_batch",
    method: "service",
    destructive: true,
    requiresConfirmation: true,
    examples: JSON.stringify([{ input: { name: "Batch A", course: "JEE Advanced 2027", startDate: "2026-10-15", timing: "07:00-10:00" } }]),
    rbacRoles: "owner",
  },
  {
    slug: "coaching.enroll_student",
    name: "Enroll a coaching student",
    description: "Enroll a student in a coaching institute. Requires name, phone. Optional: email, batchId (with capacity check), courseName, totalFees.",
    vertical: "coaching",
    inputSchema: JSON.stringify({
      type: "object",
      properties: {
        name: { type: "string", description: "Student name" },
        phone: { type: "string", description: "Student phone (min 6 chars)" },
        email: { type: "string", description: "Student email (optional)" },
        batchId: { type: "string", description: "Batch ID to enroll in (optional, with capacity check)" },
        courseName: { type: "string", description: "Course name (optional)" },
        parentName: { type: "string", description: "Parent name (optional)" },
        parentPhone: { type: "string", description: "Parent phone (optional)" },
        totalFees: { type: "number", description: "Total fees (optional)" },
      },
      required: ["name", "phone"],
      additionalProperties: false,
    }),
    handlerRef: "service:coaching/enroll_student",
    method: "service",
    destructive: true,
    requiresConfirmation: true,
    examples: JSON.stringify([{ input: { name: "Rahul", phone: "+919876543210", batchId: "batch_1" } }]),
    rbacRoles: "owner",
  },
  {
    slug: "coaching.record_fee",
    name: "Record a coaching fee payment",
    description: "Record a fee payment for a coaching student. Requires studentId, amount. If status='paid', the student's feesPaid is incremented automatically.",
    vertical: "coaching",
    inputSchema: JSON.stringify({
      type: "object",
      properties: {
        studentId: { type: "string", description: "Student ID" },
        amount: { type: "number", description: "Amount paid" },
        paymentMode: { type: "string", enum: ["upi", "cash", "card", "netbanking"], description: "Payment mode (default upi)" },
        status: { type: "string", enum: ["paid", "pending", "overdue"], description: "Status (default paid)" },
        installmentNumber: { type: "number", description: "Installment number (default 1)" },
        notes: { type: "string", description: "Notes (optional)" },
      },
      required: ["studentId", "amount"],
      additionalProperties: false,
    }),
    handlerRef: "service:coaching/record_fee",
    method: "service",
    destructive: true,
    requiresConfirmation: true,
    examples: JSON.stringify([{ input: { studentId: "stu_1", amount: 5000, paymentMode: "upi" } }]),
    rbacRoles: "owner",
  },
  {
    slug: "coaching.list_batches",
    name: "List coaching batches",
    description: "List batches for the coaching institute with optional filters (status, course).",
    vertical: "coaching",
    inputSchema: JSON.stringify({
      type: "object",
      properties: {
        status: { type: "string", description: "Filter by status (active|completed|cancelled, optional)" },
        course: { type: "string", description: "Filter by course (optional)" },
      },
      additionalProperties: false,
    }),
    handlerRef: "service:coaching/list_batches",
    method: "service",
    destructive: false,
    requiresConfirmation: false,
    examples: JSON.stringify([{ input: {}, output: { batches: [{ id: "b1", name: "Batch A", course: "JEE" }] } }]),
    rbacRoles: "owner",
  },
  {
    slug: "coaching.dashboard",
    name: "Get coaching dashboard summary",
    description: "Get a summary of the coaching institute: totalStudents, activeStudents, totalBatches, activeBatches, totalCollected.",
    vertical: "coaching",
    inputSchema: JSON.stringify({ type: "object", properties: {}, additionalProperties: false }),
    handlerRef: "service:coaching/dashboard",
    method: "service",
    destructive: false,
    requiresConfirmation: false,
    examples: JSON.stringify([{ input: {}, output: { summary: { totalStudents: 120, activeStudents: 105, totalBatches: 8, activeBatches: 6, totalCollected: 450000 } } }]),
    rbacRoles: "owner",
  },

  // ═══ Agency (2 tools) ═══
  {
    slug: "agency.list_clients",
    name: "List agency clients",
    description: "List the agency's clients (businesses the agency manages MindStack for). Optional filter by status or clientType.",
    vertical: "agency",
    inputSchema: JSON.stringify({
      type: "object",
      properties: {
        status: { type: "string", description: "Filter by status (active|trial|churned|suspended, optional)" },
        clientType: { type: "string", description: "Filter by client business type (optional)" },
      },
      additionalProperties: false,
    }),
    handlerRef: "service:agency/list_clients",
    method: "service",
    destructive: false,
    requiresConfirmation: false,
    examples: JSON.stringify([{ input: {}, output: { clients: [{ id: "c1", clientName: "Cafe A", monthlyFee: 2000 }] } }]),
    rbacRoles: "owner",
  },
  {
    slug: "agency.create_client",
    name: "Create an agency client",
    description: "Add a new client to the agency. Requires clientName, clientType, contactName, contactEmail, contactPhone, monthlyFee.",
    vertical: "agency",
    inputSchema: JSON.stringify({
      type: "object",
      properties: {
        clientName: { type: "string", description: "Client business name" },
        clientType: { type: "string", description: "Client business type (restaurant|retail|salon|...)" },
        contactName: { type: "string", description: "Contact person name" },
        contactEmail: { type: "string", description: "Contact email" },
        contactPhone: { type: "string", description: "Contact phone" },
        monthlyFee: { type: "number", description: "Monthly fee the client pays the agency" },
        costPrice: { type: "number", description: "Cost price (what agency pays MindStack, optional)" },
        planTier: { type: "string", description: "Plan tier (starter|growth|professional|business, default growth)" },
      },
      required: ["clientName", "clientType", "contactName", "contactEmail", "contactPhone", "monthlyFee"],
      additionalProperties: false,
    }),
    handlerRef: "service:agency/create_client",
    method: "service",
    destructive: true,
    requiresConfirmation: true,
    examples: JSON.stringify([{ input: { clientName: "Cafe A", clientType: "restaurant", contactName: "Owner", contactEmail: "owner@cafe.com", contactPhone: "+919876543210", monthlyFee: 2000 } }]),
    rbacRoles: "owner",
  },

  // ═══ Travel (3 tools) — Phase E7 gap-fix #4 ═══
  {
    slug: "travel.create_itinerary",
    name: "Create a travel itinerary",
    description: "Create a new travel itinerary/package (e.g. 'Goa 3N/4D Package'). Requires title, destination, pricePerPerson.",
    vertical: "travel",
    inputSchema: JSON.stringify({
      type: "object",
      properties: {
        title: { type: "string", description: "Itinerary title (e.g. 'Goa 3N/4D Package')" },
        destination: { type: "string", description: "Destination (e.g. 'Goa')" },
        duration: { type: "string", description: "Duration (e.g. '3N/4D', default '3N/4D')" },
        pricePerPerson: { type: "number", description: "Price per adult" },
        priceChild: { type: "number", description: "Price per child (optional)" },
        startDate: { type: "string", description: "Start date (ISO, optional)" },
        endDate: { type: "string", description: "End date (ISO, optional)" },
        maxGroupSize: { type: "number", description: "Max group size (optional)" },
        inclusions: { type: "array", items: { type: "string" }, description: "What's included (e.g. ['Hotels','Breakfast'])" },
        exclusions: { type: "array", items: { type: "string" }, description: "What's excluded (e.g. ['Airfare'])" },
        imageUrl: { type: "string", description: "Image URL (optional)" },
      },
      required: ["title", "destination", "pricePerPerson"],
      additionalProperties: false,
    }),
    handlerRef: "service:travel/create_itinerary",
    method: "service",
    destructive: true,
    requiresConfirmation: true,
    examples: JSON.stringify([{ input: { title: "Goa 3N/4D Package", destination: "Goa", pricePerPerson: 15000 } }]),
    rbacRoles: "owner",
  },
  {
    slug: "travel.create_booking",
    name: "Create a travel booking",
    description: "Create a travel booking for a customer. Requires customerName, customerPhone, destination, travelDate, totalAmount. Returns the booking with a unique bookingRef.",
    vertical: "travel",
    inputSchema: JSON.stringify({
      type: "object",
      properties: {
        customerName: { type: "string", description: "Customer name" },
        customerPhone: { type: "string", description: "Customer phone" },
        customerEmail: { type: "string", description: "Customer email (optional)" },
        customerId: { type: "string", description: "Existing TravelCustomer ID (optional — links the booking)" },
        itineraryId: { type: "string", description: "Existing TravelItinerary ID (optional)" },
        destination: { type: "string", description: "Destination" },
        packageName: { type: "string", description: "Package name (optional)" },
        travelDate: { type: "string", description: "Travel date (ISO)" },
        returnDate: { type: "string", description: "Return date (ISO, optional)" },
        numAdults: { type: "number", description: "Number of adults (default 1)" },
        numChildren: { type: "number", description: "Number of children (default 0)" },
        totalAmount: { type: "number", description: "Total amount" },
        paidAmount: { type: "number", description: "Amount paid (default 0)" },
        notes: { type: "string", description: "Booking notes (optional)" },
      },
      required: ["customerName", "customerPhone", "destination", "travelDate", "totalAmount"],
      additionalProperties: false,
    }),
    handlerRef: "service:travel/create_booking",
    method: "service",
    destructive: true,
    requiresConfirmation: true,
    examples: JSON.stringify([{ input: { customerName: "Anita", customerPhone: "+919876543210", destination: "Goa", travelDate: "2026-11-15", totalAmount: 30000 } }]),
    rbacRoles: "owner",
  },
  {
    slug: "travel.list_customers",
    name: "List travel customers",
    description: "List the travel agency's customers with optional search. Returns the most recent 50 customers.",
    vertical: "travel",
    inputSchema: JSON.stringify({
      type: "object",
      properties: {
        search: { type: "string", description: "Search by name, phone, or email (optional)" },
      },
      additionalProperties: false,
    }),
    handlerRef: "service:travel/list_customers",
    method: "service",
    destructive: false,
    requiresConfirmation: false,
    examples: JSON.stringify([{ input: {}, output: { customers: [{ id: "c1", name: "Anita", totalBookings: 3 }] } }]),
    rbacRoles: "owner",
  },

  // ═══ Cross-vertical (6 tools) ═══
  {
    slug: "invoice.create",
    name: "Create a GST invoice",
    description: "Create a universal GST-compliant invoice for any business type. Requires customerName + items[] (each with itemType, name, unitPrice, quantity). Returns the invoice with invoiceNumber + grandTotal.",
    vertical: null,
    inputSchema: JSON.stringify({
      type: "object",
      properties: {
        customerName: { type: "string", description: "Customer name" },
        customerPhone: { type: "string", description: "Customer phone (optional)" },
        customerEmail: { type: "string", description: "Customer email (optional)" },
        items: { type: "array", items: { type: "object", properties: { itemType: { type: "string", enum: ["service", "product", "package", "fee", "discount"] }, name: { type: "string" }, unitPrice: { type: "number" }, quantity: { type: "number" }, gstRate: { type: "number" } } }, description: "Invoice line items (min 1)" },
        notes: { type: "string", description: "Invoice notes (optional)" },
      },
      required: ["customerName", "items"],
      additionalProperties: false,
    }),
    handlerRef: "service:invoice/create",
    method: "service",
    destructive: true,
    requiresConfirmation: true,
    examples: JSON.stringify([{ input: { customerName: "ABC Corp", items: [{ itemType: "service", name: "Consulting", unitPrice: 5000, quantity: 1 }] } }]),
    rbacRoles: "owner",
  },
  {
    slug: "invoice.list",
    name: "List invoices",
    description: "List the business's invoices with optional filters (status, customerId). Returns the most recent 50 invoices.",
    vertical: null,
    inputSchema: JSON.stringify({
      type: "object",
      properties: {
        status: { type: "string", description: "Filter by status (draft|finalized|void, optional)" },
        customerId: { type: "string", description: "Filter by customer ID (optional)" },
      },
      additionalProperties: false,
    }),
    handlerRef: "service:invoice/list",
    method: "service",
    destructive: false,
    requiresConfirmation: false,
    examples: JSON.stringify([{ input: {}, output: { invoices: [{ id: "inv_1", invoiceNumber: "INV-001", grandTotal: 5000 }] } }]),
    rbacRoles: "owner",
  },
  {
    slug: "invoice.send",
    name: "Send an invoice",
    description: "Mark an invoice as finalized so it can be shared with the customer. Returns a share URL.",
    vertical: null,
    inputSchema: JSON.stringify({
      type: "object",
      properties: { invoiceId: { type: "string", description: "The invoice ID to send" } },
      required: ["invoiceId"],
      additionalProperties: false,
    }),
    handlerRef: "service:invoice/send",
    method: "service",
    destructive: true,
    requiresConfirmation: true,
    examples: JSON.stringify([{ input: { invoiceId: "inv_1" }, output: { status: "finalized", shareUrl: "..." } }]),
    rbacRoles: "owner",
  },
  {
    slug: "customer.create",
    name: "Create a customer",
    description: "Create a new customer record. Requires name + phone. Deduplicates by phone (returns an error if a customer with the same phone exists).",
    vertical: null,
    inputSchema: JSON.stringify({
      type: "object",
      properties: {
        name: { type: "string", description: "Customer name" },
        phone: { type: "string", description: "Customer phone (unique per tenant)" },
        email: { type: "string", description: "Customer email (optional)" },
        city: { type: "string", description: "Customer city (optional)" },
        address: { type: "string", description: "Customer address (optional)" },
      },
      required: ["name", "phone"],
      additionalProperties: false,
    }),
    handlerRef: "service:customer/create",
    method: "service",
    destructive: false,
    requiresConfirmation: false,
    examples: JSON.stringify([{ input: { name: "Anita Sharma", phone: "+919876543210" } }]),
    rbacRoles: "owner",
  },
  {
    slug: "customer.list",
    name: "List customers",
    description: "List the business's customers with optional filter by segment (new|regular|vip|at_risk|churned). Returns the most recent 50 customers.",
    vertical: null,
    inputSchema: JSON.stringify({
      type: "object",
      properties: {
        segment: { type: "string", description: "Filter by segment (optional)" },
      },
      additionalProperties: false,
    }),
    handlerRef: "service:customer/list",
    method: "service",
    destructive: false,
    requiresConfirmation: false,
    examples: JSON.stringify([{ input: {}, output: { customers: [{ id: "c1", name: "Anita", phone: "...", lifetimeValue: 240000 }] } }]),
    rbacRoles: "owner",
  },
  {
    slug: "customer.update",
    name: "Update a customer",
    description: "Update a customer's fields (name, email, city, address, etc.). Pass the customerId + the fields to update.",
    vertical: null,
    inputSchema: JSON.stringify({
      type: "object",
      properties: {
        customerId: { type: "string", description: "Customer ID to update" },
        name: { type: "string", description: "New name (optional)" },
        email: { type: "string", description: "New email (optional)" },
        city: { type: "string", description: "New city (optional)" },
        address: { type: "string", description: "New address (optional)" },
      },
      required: ["customerId"],
      additionalProperties: false,
    }),
    handlerRef: "service:customer/update",
    method: "service",
    destructive: true,
    requiresConfirmation: true,
    examples: JSON.stringify([{ input: { customerId: "c1", city: "Mumbai" } }]),
    rbacRoles: "owner",
  },
  {
    slug: "report.generate",
    name: "Generate a business report",
    description: "Generate a summary report of the business: totalRevenue, invoiceCount, customerCount, productCount. Optional period filter.",
    vertical: null,
    inputSchema: JSON.stringify({
      type: "object",
      properties: {
        period: { type: "string", description: "Report period (e.g. 'last_30_days', 'this_month', 'all-time', default 'all-time')" },
      },
      additionalProperties: false,
    }),
    handlerRef: "service:report/generate",
    method: "service",
    destructive: false,
    requiresConfirmation: false,
    examples: JSON.stringify([{ input: { period: "all-time" }, output: { totalRevenue: 1250000, invoiceCount: 87, customerCount: 245, productCount: 32 } }]),
    rbacRoles: "owner",
  },
  {
    slug: "frontend.navigate",
    name: "Navigate the dashboard to a specific tab",
    description: "Tell the frontend to switch the dashboard to a specific tab + optional sub-tab + optional prefill values. Use this after creating an object so the user sees the result. Valid tabs: ai_copilot, overview, asset, restaurant, retail, salon, msme, auto, crm, medical, electronics, coaching, agency-clients, conversations, analytics, broadcasts, campaigns, tickets.",
    vertical: null,
    inputSchema: JSON.stringify({
      type: "object",
      properties: {
        tab: { type: "string", description: "Dashboard tab ID (e.g. 'asset', 'restaurant', 'overview', 'ai_copilot')" },
        subTab: { type: "string", description: "Sub-tab within the tab (e.g. 'promote' for the asset tab)" },
        prefill: { type: "object", description: "Optional prefill values for the tab's form (e.g. { objective: 'offer', discountPct: 5 })" },
      },
      required: ["tab"],
      additionalProperties: false,
    }),
    handlerRef: "frontend:navigate",
    method: "service",
    destructive: false,
    requiresConfirmation: false,
    examples: JSON.stringify([{ input: { tab: "asset", subTab: "promote", prefill: { objective: "offer" } }, output: { navigated: true } }]),
    rbacRoles: null,
  },
  // ─── Phase E6 — Computer-use fallback: Playwright-driven headless browser ──
  {
    slug: "browser.use",
    name: "Drive the dashboard UI via Playwright (computer-use fallback)",
    description: "Drive the dashboard UI via Playwright. Use this as a LAST RESORT when no API tool exists for the requested feature. Actions: screenshot, click, type, navigate.",
    vertical: null,
    inputSchema: JSON.stringify({
      type: "object",
      properties: {
        action: { type: "string", enum: ["screenshot", "click", "type", "navigate"], description: "Browser action to perform. 'screenshot' returns a base64 PNG of the current page. 'click' clicks the element matching `selector`. 'type' fills `text` into the element matching `selector`. 'navigate' loads `url` in the browser." },
        selector: { type: "string", description: "CSS selector for the element (required for click + type)" },
        text: { type: "string", description: "Text to type into the element (required for type)" },
        url: { type: "string", description: "URL to navigate to (required for navigate)" },
      },
      required: ["action"],
      additionalProperties: false,
    }),
    handlerRef: "service:browser/use",
    method: "service",
    destructive: true, // browser actions can modify state (e.g. submit a form)
    requiresConfirmation: true,
    examples: JSON.stringify([
      {
        input: { action: "screenshot" },
        output: { ok: true, screenshot: "<base64 PNG>", url: "https://app.example.com/dashboard", title: "Dashboard" },
      },
      {
        input: { action: "navigate", url: "https://app.example.com/dashboard" },
        output: { ok: true, url: "https://app.example.com/dashboard", title: "Dashboard" },
      },
      {
        input: { action: "click", selector: "button.submit" },
        output: { ok: true, url: "https://app.example.com/success", title: "Success" },
      },
      {
        input: { action: "type", selector: "input[name=email]", text: "test@example.com" },
        output: { ok: true, url: "https://app.example.com/dashboard", title: "Dashboard" },
      },
    ]),
    successCheck: JSON.stringify({ path: "data.ok", equals: true }),
    rbacRoles: "owner", // only owners can drive the browser — this is a powerful tool
  },
]

// ─── Legacy tool → CopilotTool row mapper ─────────────────────────────────

function legacyToCopilotRow(def: ToolDefinition, industries: string[]): any {
  const properties: Record<string, any> = {}
  const required: string[] = []
  for (const [key, spec] of Object.entries(def.parameters || {})) {
    properties[key] = {
      type: spec.type,
      description: spec.description,
      ...(spec.enum ? { enum: spec.enum } : {}),
    }
    if (spec.required) required.push(key)
  }
  let vertical: string | null = null
  if (industries.includes("*") || industries.length > 1) {
    vertical = null
  } else if (industries.length === 1) {
    vertical = industries[0]
  }
  return {
    slug: def.name,
    name: def.name,
    description: def.description,
    vertical,
    inputSchema: JSON.stringify({
      type: "object",
      properties,
      required,
      additionalProperties: false,
    }),
    outputSchema: null,
    preconditions: null,
    handlerRef: `legacy:${def.name}`,
    method: "service",
    path: null,
    destructive: !!def.mutates,
    requiresConfirmation: !!def.mutates,
    examples: null,
    successCheck: null,
    costEstimate: def.mutates ? 3 : 1,
    enabled: true,
    rbacRoles: null,
  }
}

// ─── Main ──────────────────────────────────────────────────────────────────

async function main() {
  console.log("=== Phase E1 + E3 — Seed Capability Map ===\n")

  const allBusinessTypes = [
    "restaurant", "retail", "medical_store", "real_estate",
    "electronics", "salon", "auto_service", "travel", "agency", "msme", "other",
  ]
  const seenSlugs = new Set<string>()
  const legacyRows: any[] = []
  for (const bt of allBusinessTypes) {
    const tools = getLegacyToolsForIndustry(bt)
    for (const def of tools) {
      if (seenSlugs.has(def.name)) continue
      seenSlugs.add(def.name)
      const registered = getLegacyRegisteredTool(def.name)
      const industries = registered?.industries || ["*"]
      legacyRows.push(legacyToCopilotRow(def, industries))
    }
  }
  console.log(`Collected ${legacyRows.length} legacy tools from the in-memory registry.`)

  const allRows = [...legacyRows, ...TERMINAL_TOOLS, ...PHASE_E3_TOOLS]
  console.log(`Total tools to upsert: ${allRows.length} (${legacyRows.length} legacy + ${TERMINAL_TOOLS.length} terminal + ${PHASE_E3_TOOLS.length} Phase E3 vertical)`)

  let upserted = 0
  for (const row of allRows) {
    try {
      await db.copilotTool.upsert({
        where: { slug: row.slug },
        create: row,
        update: {
          name: row.name,
          description: row.description,
          vertical: row.vertical,
          inputSchema: row.inputSchema,
          outputSchema: row.outputSchema,
          preconditions: row.preconditions,
          handlerRef: row.handlerRef,
          method: row.method,
          path: row.path,
          destructive: row.destructive,
          requiresConfirmation: row.requiresConfirmation,
          examples: row.examples,
          successCheck: row.successCheck,
          costEstimate: row.costEstimate,
          enabled: row.enabled,
          rbacRoles: row.rbacRoles,
        },
      })
      upserted++
    } catch (err: any) {
      console.error(`Failed to upsert tool '${row.slug}':`, err?.message)
    }
  }
  console.log(`Upserted ${upserted}/${allRows.length} tools.`)

  // ─── Phase E7 gap-fix #10: Seed capability edges ──────────────────────
  // The capability graph enables the planner's validatePlan() to check
  // prerequisites (e.g. asset-promotion.create requires asset-promotion.list_audiences).
  // Without edges, validatePlan() is a no-op.
  console.log("\nSeeding capability edges...")
  const edgeDefs = [
    // asset-promotion.create requires storefront published (checked at runtime, not a tool edge)
    // asset-promotion.send requires asset-promotion.create (the promotion must exist first)
    { from: "asset-promotion.send", to: "asset-promotion.create", relation: "prerequisite" },
    // asset-promotion.cancel requires asset-promotion.create
    { from: "asset-promotion.cancel", to: "asset-promotion.create", relation: "prerequisite" },
    // campaign.enroll requires campaign.create
    { from: "campaign.enroll", to: "campaign.create", relation: "prerequisite" },
    // campaign.pause requires campaign.create
    { from: "campaign.pause", to: "campaign.create", relation: "prerequisite" },
    // ticket.close requires ticket.create
    { from: "ticket.close", to: "ticket.create", relation: "prerequisite" },
    // ticket.assign requires ticket.create
    { from: "ticket.assign", to: "ticket.create", relation: "prerequisite" },
    // invoice.send requires invoice.create
    { from: "invoice.send", to: "invoice.create", relation: "prerequisite" },
    // travel.create_booking requires travel.create_itinerary (optional but recommended)
    { from: "travel.create_booking", to: "travel.create_itinerary", relation: "prerequisite" },
  ]
  let edgesUpserted = 0
  for (const edge of edgeDefs) {
    try {
      const fromTool = await db.copilotTool.findUnique({ where: { slug: edge.from }, select: { id: true } })
      const toTool = await db.copilotTool.findUnique({ where: { slug: edge.to }, select: { id: true } })
      if (!fromTool || !toTool) continue
      await db.copilotCapabilityEdge.upsert({
        where: { fromToolId_toToolId_relation: { fromToolId: fromTool.id, toToolId: toTool.id, relation: edge.relation } },
        create: { fromToolId: fromTool.id, toToolId: toTool.id, relation: edge.relation },
        update: {},
      })
      edgesUpserted++
    } catch {
      // skip duplicates
    }
  }
  console.log(`Upserted ${edgesUpserted} capability edges.`)

  const total = await db.copilotTool.count()
  const edgeCount = await db.copilotCapabilityEdge.count()
  console.log(`\nFinal CopilotTool count: ${total}`)
  console.log(`Final CopilotCapabilityEdge count: ${edgeCount}`)
  console.log("\n✓ Seed complete.")
}

main()
  .catch((err) => {
    console.error("Seed failed:", err)
    process.exit(1)
  })
  .finally(async () => {
    await db.$disconnect()
  })
