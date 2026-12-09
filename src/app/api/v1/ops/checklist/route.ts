import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { db } from "@/lib/db"
import { z } from "zod"

// ─── GET /api/v1/ops/checklist?date=YYYY-MM-DD ─────────────────────────────────
// Returns the daily checklist for the given date (defaults to today).
// If no checklist exists for today yet, seeds the tenant's recurring tasks.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const dateParam = req.nextUrl.searchParams.get("date")
  const date = dateParam ? new Date(dateParam) : new Date()
  if (isNaN(date.getTime())) return errorResponse("Invalid date", 400)

  // Compute day window in local time to match the seeded checklist
  const startOfDay = new Date(date)
  startOfDay.setHours(0, 0, 0, 0)
  const endOfDay = new Date(startOfDay)
  endOfDay.setDate(endOfDay.getDate() + 1)

  let items = await db.dailyChecklistItem.findMany({
    where: { tenantId: ctx.tenant.id, date: { gte: startOfDay, lt: endOfDay } },
    orderBy: [{ category: "asc" }, { createdAt: "asc" }],
  })

  // Auto-seed recurring tasks if today's checklist is empty
  if (items.length === 0) {
    const recurring = await db.dailyChecklistItem.findMany({
      where: { tenantId: ctx.tenant.id, isRecurring: true },
      distinct: ["task"],
      orderBy: { createdAt: "asc" },
      take: 20,
    })

    if (recurring.length > 0) {
      const seedTasks = recurring.map((r) => ({
        tenantId: ctx.tenant.id,
        date: startOfDay,
        task: r.task,
        category: r.category,
        isCompleted: false,
        isRecurring: true,
        recurrencePattern: r.recurrencePattern,
      }))
      await db.dailyChecklistItem.createMany({ data: seedTasks })
      items = await db.dailyChecklistItem.findMany({
        where: { tenantId: ctx.tenant.id, date: { gte: startOfDay, lt: endOfDay } },
        orderBy: [{ category: "asc" }, { createdAt: "asc" }],
      })
    } else {
      // Bootstrap default checklist items the first time (industry-flavored)
      const businessType = ctx.tenant.businessType
      const defaults = DEFAULT_CHECKLIST[businessType] || DEFAULT_CHECKLIST.default
      const seedTasks = defaults.map((t) => ({
        tenantId: ctx.tenant.id,
        date: startOfDay,
        task: t.task,
        category: t.category,
        isCompleted: false,
        isRecurring: true,
        recurrencePattern: "daily",
      }))
      await db.dailyChecklistItem.createMany({ data: seedTasks })
      items = await db.dailyChecklistItem.findMany({
        where: { tenantId: ctx.tenant.id, date: { gte: startOfDay, lt: endOfDay } },
        orderBy: [{ category: "asc" }, { createdAt: "asc" }],
      })
    }
  }

  const completed = items.filter((i) => i.isCompleted).length
  return json({
    date: startOfDay.toISOString().slice(0, 10),
    items,
    summary: { total: items.length, completed, pending: items.length - completed },
  })
}

// ─── POST /api/v1/ops/checklist ────────────────────────────────────────────────
// Add a new task to today's checklist (or as a recurring template).
const createSchema = z.object({
  task: z.string().min(1).max(200),
  category: z.enum(["opening", "operations", "closing", "marketing", "general"]).default("general"),
  isRecurring: z.boolean().default(false),
  recurrencePattern: z.enum(["daily", "weekly", "monthly"]).default("daily"),
  date: z.string().optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const body = await req.json().catch(() => ({}))
  const parsed = createSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  const date = parsed.data.date ? new Date(parsed.data.date) : new Date()
  date.setHours(0, 0, 0, 0)

  const item = await db.dailyChecklistItem.create({
    data: {
      tenantId: ctx.tenant.id,
      date,
      task: parsed.data.task,
      category: parsed.data.category,
      isRecurring: parsed.data.isRecurring,
      recurrencePattern: parsed.data.recurrencePattern,
    },
  })

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "session_started",
    properties: { action: "checklist_item_added", itemId: item.id, task: item.task },
  }).catch(() => {})

  return json({ item }, 201)
}

// ─── Default checklist seeds per industry (Indian business context) ──────────
const DEFAULT_CHECKLIST: Record<string, Array<{ task: string; category: string }>> = {
  restaurant: [
    { task: "Open shop — switch on lights, AC, billing POS", category: "opening" },
    { task: "Check inventory — fresh veggies, dal, rice, spices", category: "operations" },
    { task: "Send today's special on WhatsApp broadcast", category: "marketing" },
    { task: "Prep kitchen — marinate chicken, knead dough, chop salads", category: "operations" },
    { task: "Reconcile cash drawer + Zomato/Swiggy orders", category: "closing" },
  ],
  medical_store: [
    { task: "Open shop — switch on fridge for insulin/vaccines", category: "opening" },
    { task: "Check inventory — strip stock for fast-moving salts", category: "operations" },
    { task: "Send refill reminders to chronic patients", category: "marketing" },
    { task: "Verify expiry dates for the month", category: "operations" },
    { task: "Reconcile cash + credit ledger", category: "closing" },
  ],
  electronics: [
    { task: "Open shop — power on demo phones, TV displays", category: "opening" },
    { task: "Check inventory — accessories, fast-movers", category: "operations" },
    { task: "Send warranty expiry follow-ups", category: "marketing" },
    { task: "Update service-request board", category: "operations" },
    { task: "Reconcile cash + EMI ledger", category: "closing" },
  ],
  salon: [
    { task: "Open shop — clean stations, sterilize tools", category: "opening" },
    { task: "Check inventory — shampoos, colors, blades", category: "operations" },
    { task: "Send appointment reminders for today", category: "marketing" },
    { task: "Confirm stylists' shift roster", category: "operations" },
    { task: "Reconcile cash + card machine", category: "closing" },
  ],
  retail: [
    { task: "Open shop — switch on lights, billing POS", category: "opening" },
    { task: "Check inventory — fast-moving SKUs", category: "operations" },
    { task: "Send birthday wishes + 15% off coupon", category: "marketing" },
    { task: "Restock shelves from godown", category: "operations" },
    { task: "Reconcile cash + card machine", category: "closing" },
  ],
  auto_service: [
    { task: "Open garage — switch on compressors, lifters", category: "opening" },
    { task: "Check inventory — engine oil, filters, brake pads", category: "operations" },
    { task: "Send service-due reminders to vehicle owners", category: "marketing" },
    { task: "Update job-card board", category: "operations" },
    { task: "Reconcile cash + card machine", category: "closing" },
  ],
  travel: [
    { task: "Open office — switch on CRM, email client", category: "opening" },
    { task: "Check booking calendar for today's departures", category: "operations" },
    { task: "Send 24h departure reminders", category: "marketing" },
    { task: "Update visa/passport submission tracker", category: "operations" },
    { task: "Reconcile cash + UPI receipts", category: "closing" },
  ],
  real_estate: [
    { task: "Open office — switch on CRM, refresh leads board", category: "opening" },
    { task: "Check site-visit schedule for today", category: "operations" },
    { task: "Send follow-up SMS to warm leads", category: "marketing" },
    { task: "Update inventory of available units", category: "operations" },
    { task: "Reconcile token money receipts", category: "closing" },
  ],
  agency: [
    { task: "Open office — switch on CRM, dashboards", category: "opening" },
    { task: "Check client renewal calendar", category: "operations" },
    { task: "Send renewal reminders to clients", category: "marketing" },
    { task: "Update deliverables tracker per client", category: "operations" },
    { task: "Reconcile invoicing + retainers", category: "closing" },
  ],
  default: [
    { task: "Open shop", category: "opening" },
    { task: "Check inventory", category: "operations" },
    { task: "Send daily special on WhatsApp", category: "marketing" },
    { task: "Reconcile cash drawer", category: "closing" },
  ],
}
