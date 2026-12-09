import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { z } from "zod"
import {
  upsertGuestProfile,
  getGuestByPhone,
  deriveFavoriteItems,
} from "@/lib/restaurant-erp/loyalty-service"
import { db } from "@/lib/db"

export const runtime = "nodejs"
export const maxDuration = 15

// ─── GET /api/v1/restaurant/loyalty/guests ─────────────────────────────────
// List guest profiles for the tenant (basic listing — pagination via
// ?limit=&offset=). Optional filter: ?phone= for an exact phone lookup
// (redirects to getGuestByPhone).
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse("Restaurant module is only available for restaurant businesses", 403)
  }

  const sp = req.nextUrl.searchParams
  const phone = sp.get("phone")
  if (phone) {
    const r = await getGuestByPhone(ctx.tenant.id, phone)
    if (!r.success) return errorResponse(r.error, 404)
    return json(r.data)
  }

  const limit = Math.max(1, Math.min(Number(sp.get("limit") ?? 50), 200))
  const offset = Math.max(0, Number(sp.get("offset") ?? 0))
  const [guests, total] = await Promise.all([
    db.restGuestProfile.findMany({
      where: { tenantId: ctx.tenant.id },
      orderBy: { updatedAt: "desc" },
      take: limit,
      skip: offset,
    }),
    db.restGuestProfile.count({ where: { tenantId: ctx.tenant.id } }),
  ])
  return json({ guests, total, limit, offset })
}

// ─── POST /api/v1/restaurant/loyalty/guests ───────────────────────────────
// Upsert (create-or-update) a guest profile keyed by phone.
// Body: { phone, name?, email?, dietaryPreferences?, allergenAvoid?, marketingOptIn? }
const upsertGuestSchema = z.object({
  phone: z.string().min(1, "phone is required"),
  name: z.string().optional().nullable(),
  email: z.string().email().optional().nullable(),
  dietaryPreferences: z.array(z.string()).optional().nullable(),
  allergenAvoid: z.array(z.string()).optional().nullable(),
  marketingOptIn: z.boolean().optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse("Restaurant module is only available for restaurant businesses", 403)
  }

  const body = await req.json().catch(() => ({}))
  const parsed = upsertGuestSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  const result = await upsertGuestProfile(ctx.tenant.id, parsed.data)
  if (!result.success) return errorResponse(result.error, 400)

  // Derive favorite items immediately if the guest has order history (no-op
  // if no orders — favoriteItems stays null).
  await deriveFavoriteItems(ctx.tenant.id, result.data.guest.id).catch(() => {})

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: result.data.created ? "restaurant_guest_created" : "restaurant_guest_updated",
    properties: { guestId: result.data.guest.id, phone: parsed.data.phone },
  }).catch(() => {})

  return json(result.data, result.data.created ? 201 : 200)
}
