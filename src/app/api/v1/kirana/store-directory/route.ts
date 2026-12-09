import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { db } from "@/lib/db"
import { validateUpiVpa } from "@/lib/kirana-upi"
import { z } from "zod"

// ─── GET /api/v1/kirana/store-directory ───────────────────────────────────────
// Returns the tenant's StoreDirectory row. Auto-creates a default row if one
// doesn't exist yet (seeded from the tenant's name + city).
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  let storeDir = await db.storeDirectory.findUnique({
    where: { tenantId: ctx.tenant.id },
  })

  if (!storeDir) {
    storeDir = await db.storeDirectory.create({
      data: {
        tenantId: ctx.tenant.id,
        name: ctx.tenant.name,
        city: ctx.tenant.city,
        phone: ctx.tenant.whatsappNumber,
        isDiscoverable: false,
        isActive: true,
      },
    })
  }

  return json({ storeDirectory: storeDir })
}

// ─── PUT /api/v1/kirana/store-directory ───────────────────────────────────────
// Update store-directory fields. Validates upiVpa format. Auto-creates the row
// if missing (same default as GET) so PUT is idempotent.
const updateSchema = z.object({
  name: z.string().min(1).max(200).optional(),
  description: z.string().max(500).nullable().optional(),
  phone: z.string().max(20).nullable().optional(),
  address: z.string().max(500).nullable().optional(),
  city: z.string().max(100).nullable().optional(),
  latitude: z.number().min(-90).max(90).nullable().optional(),
  longitude: z.number().min(-180).max(180).nullable().optional(),
  upiVpa: z.string().max(120).nullable().optional(),
  upiName: z.string().max(200).nullable().optional(),
  isDiscoverable: z.boolean().optional(),
  isActive: z.boolean().optional(),
})

export async function PUT(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const body = await req.json().catch(() => ({}))
  const parsed = updateSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  if (parsed.data.upiVpa && !validateUpiVpa(parsed.data.upiVpa)) {
    return errorResponse(
      "Invalid UPI VPA format. Expected 'username@bank-handle' (e.g. shop@okhdfcbank).",
      422
    )
  }

  // Ensure row exists
  let storeDir = await db.storeDirectory.findUnique({
    where: { tenantId: ctx.tenant.id },
  })
  if (!storeDir) {
    storeDir = await db.storeDirectory.create({
      data: {
        tenantId: ctx.tenant.id,
        name: ctx.tenant.name,
        city: ctx.tenant.city,
        phone: ctx.tenant.whatsappNumber,
      },
    })
  }

  const updated = await db.storeDirectory.update({
    where: { tenantId: ctx.tenant.id },
    data: parsed.data,
  })

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "session_started",
    properties: { action: "store_directory_updated", fields: Object.keys(parsed.data) },
  }).catch(() => {})

  return json({ storeDirectory: updated })
}
