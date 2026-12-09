import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { z } from "zod"

// ─── GET /api/v1/restaurant/specials ────────────────────────────────────────
// List today's specials (or all specials if `all=true`)
function startOfDay(d: Date) {
  const x = new Date(d)
  x.setHours(0, 0, 0, 0)
  return x
}
function endOfDay(d: Date) {
  const x = new Date(d)
  x.setHours(23, 59, 59, 999)
  return x
}

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse("Restaurant module is only available for restaurant businesses", 403)
  }

  const all = req.nextUrl.searchParams.get("all") === "true"
  const meal = req.nextUrl.searchParams.get("meal") // lunch|dinner

  const where: any = { tenantId: ctx.tenant.id }
  if (!all) {
    where.availableDate = { gte: startOfDay(new Date()), lte: endOfDay(new Date()) }
    where.isActive = true
  }
  if (meal === "lunch") where.isLunch = true
  if (meal === "dinner") where.isDinner = true

  const [specials, total] = await Promise.all([
    db.restDailySpecial.findMany({
      where,
      orderBy: { availableDate: "desc" },
    }),
    db.restDailySpecial.count({ where }),
  ])

  return json({ specials, total })
}

// ─── POST /api/v1/restaurant/specials ────────────────────────────────────────
const specialSchema = z.object({
  menuItemId: z.string().optional().nullable(),
  specialName: z.string().min(1, "Special name is required"),
  description: z.string().optional(),
  price: z.number().min(0, "Price must be >= 0"),
  availableDate: z.string().optional(),
  isLunch: z.boolean().optional(),
  isDinner: z.boolean().optional(),
  isActive: z.boolean().optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse("Restaurant module is only available for restaurant businesses", 403)
  }

  const body = await req.json().catch(() => ({}))
  const parsed = specialSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  const { availableDate, ...rest } = parsed.data
  const data: any = { ...rest, tenantId: ctx.tenant.id }
  if (availableDate) {
    const d = new Date(availableDate)
    if (!isNaN(d.getTime())) data.availableDate = d
  }

  const special = await db.restDailySpecial.create({ data })

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "special_created",
    properties: { specialId: special.id, name: special.specialName },
  })

  return json({ special }, 201)
}
