import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { z } from "zod"

// ─── GET /api/v1/travel/itineraries ─────────────────────────────────────────
// List itineraries with filters: destination, status, search
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  if (ctx.tenant.businessType !== "travel") {
    return errorResponse("Travel module is only available for travel businesses", 403)
  }

  const destination = req.nextUrl.searchParams.get("destination")
  const status = req.nextUrl.searchParams.get("status")
  const search = req.nextUrl.searchParams.get("search")

  const where: any = { tenantId: ctx.tenant.id }
  if (destination) where.destination = { contains: destination }
  if (status) where.status = status
  if (search) {
    where.OR = [
      { title: { contains: search } },
      { destination: { contains: search } },
      { description: { contains: search } },
    ]
  }

  const [itineraries, total, byDestination, byStatus] = await Promise.all([
    db.travelItinerary.findMany({
      where,
      orderBy: [{ createdAt: "desc" }],
      take: 200,
    }),
    db.travelItinerary.count({ where }),
    db.travelItinerary.groupBy({
      by: ["destination"],
      where: { tenantId: ctx.tenant.id },
      _count: true,
    }),
    db.travelItinerary.groupBy({
      by: ["status"],
      where: { tenantId: ctx.tenant.id },
      _count: true,
    }),
  ])

  return json({
    itineraries,
    total,
    destinationCounts: byDestination.reduce((acc, d) => ({ ...acc, [d.destination]: d._count }), {}),
    statusCounts: byStatus.reduce((acc, s) => ({ ...acc, [s.status]: s._count }), {}),
  })
}

// ─── POST /api/v1/travel/itineraries ──────────────────────────────────────────
const itinerarySchema = z.object({
  title: z.string().min(1, "Title is required"),
  destination: z.string().min(1, "Destination is required"),
  duration: z.string().min(1, "Duration is required"),
  description: z.string().optional(),
  inclusions: z.string().optional(),        // JSON: ["Hotels","Breakfast","Sightseeing","Transfers"]
  exclusions: z.string().optional(),         // JSON: ["Airfare","Lunch","Personal expenses"]
  pricePerPerson: z.number().min(0, "Price must be >= 0"),
  priceChild: z.number().min(0).optional(),
  startDate: z.string().optional(),
  endDate: z.string().optional(),
  status: z.string().optional(),
  maxGroupSize: z.number().int().min(0).optional(),
  imageUrl: z.string().optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  if (ctx.tenant.businessType !== "travel") {
    return errorResponse("Travel module is only available for travel businesses", 403)
  }

  const body = await req.json().catch(() => ({}))
  const parsed = itinerarySchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  const { startDate, endDate, inclusions, exclusions, ...rest } = parsed.data
  const data: any = { ...rest, tenantId: ctx.tenant.id }
  if (startDate) {
    const d = new Date(startDate)
    if (!isNaN(d.getTime())) data.startDate = d
  }
  if (endDate) {
    const d = new Date(endDate)
    if (!isNaN(d.getTime())) data.endDate = d
  }
  if (inclusions) data.inclusions = inclusions
  if (exclusions) data.exclusions = exclusions

  const itinerary = await db.travelItinerary.create({ data })

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "travel_itinerary_created",
    properties: { itineraryId: itinerary.id, title: itinerary.title, destination: itinerary.destination },
  })

  return json({ itinerary }, 201)
}
