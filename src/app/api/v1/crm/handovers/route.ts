import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { logCrmAudit } from "@/lib/real-estate-audit-log"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/crm/handovers?bookingId=... — list CrmHandover with punch list
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "real_estate") return errorResponse("CRM is only available for Real Estate businesses", 403)

  const bookingId = req.nextUrl.searchParams.get("bookingId")
  const where: any = { tenantId: ctx.tenant.id }
  if (bookingId) where.bookingId = bookingId

  const handovers = await db.crmHandover.findMany({
    where,
    include: { punchList: { orderBy: { createdAt: "asc" } } },
    orderBy: { createdAt: "desc" },
  })
  return json({ handovers, count: handovers.length })
}

const handoverSchema = z.object({
  bookingId: z.string().min(1),
  scheduledAt: z.string().optional(),
  handoverLetterUrl: z.string().optional(),
  inspectionNotes: z.string().optional(),
  createdBy: z.string().optional(),
})

// Default 5 punch-list items seeded on every new handover
const DEFAULT_PUNCH_LIST = [
  { description: "Paint touch-ups — check for cracks/dampness on all walls", category: "snag" },
  { description: "Door & window alignment — check for squeak/gap", category: "snag" },
  { description: "Electrical fixtures — verify all switches & sockets working", category: "snag" },
  { description: "Plumbing — check for leakage in kitchen & bathrooms", category: "snag" },
  { description: "Flooring — check for tile/skirting chips & cracks", category: "snag" },
]

// POST /api/v1/crm/handovers — create (auto-seeds default 5 punch-list items)
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "real_estate") return errorResponse("CRM is only available for Real Estate businesses", 403)

  const body = await req.json().catch(() => ({}))
  const parsed = handoverSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  const booking = await db.crmBooking.findFirst({ where: { id: parsed.data.bookingId, tenantId: ctx.tenant.id } })
  if (!booking) return errorResponse("Booking not found", 404)

  const handover = await db.crmHandover.create({
    data: {
      tenantId: ctx.tenant.id,
      bookingId: parsed.data.bookingId,
      scheduledAt: parsed.data.scheduledAt ? new Date(parsed.data.scheduledAt) : null,
      handoverLetterUrl: parsed.data.handoverLetterUrl,
      inspectionNotes: parsed.data.inspectionNotes,
      createdBy: parsed.data.createdBy ?? ctx.user.id,
      status: parsed.data.scheduledAt ? "scheduled" : "pending",
      punchList: {
        create: DEFAULT_PUNCH_LIST,
      },
    },
    include: { punchList: { orderBy: { createdAt: "asc" } } },
  })

  await logCrmAudit(ctx.tenant.id, "create", "CrmHandover", handover.id, undefined, { handoverId: handover.id, bookingId: parsed.data.bookingId, punchListCount: DEFAULT_PUNCH_LIST.length }, ctx.user.id)
  return json({ handover }, 201)
}
