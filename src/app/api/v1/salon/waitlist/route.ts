import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { addToWaitlist, getWaitlistEntries } from "@/lib/salon-waitlist"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/salon/waitlist?status=waiting|notified|confirmed|expired&serviceId=...
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "salon") return errorResponse("Salon module only", 403)

  const status = req.nextUrl.searchParams.get("status") || "waiting"
  const serviceId = req.nextUrl.searchParams.get("serviceId")

  const result = await getWaitlistEntries(ctx.tenant.id, {
    status: status === "all" ? undefined : status,
    serviceId: serviceId || undefined,
  })
  if (!result.success) return errorResponse(result.error, 400)
  return json({ waitlist: result.data, count: result.data.length })
}

const addSchema = z.object({
  customerName: z.string().min(1),
  customerPhone: z.string().min(6),
  serviceId: z.string(),
  preferredDate: z.string(),
  preferredTimeWindow: z.enum(["morning", "afternoon", "evening"]).optional(),
  stylistId: z.string().optional(),
  customerId: z.string().optional(),
})

// POST /api/v1/salon/waitlist — add to waitlist
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "salon") return errorResponse("Salon module only", 403)

  const body = await req.json().catch(() => ({}))
  const parsed = addSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message, 422)

  const result = await addToWaitlist({
    tenantId: ctx.tenant.id,
    customerName: parsed.data.customerName,
    customerPhone: parsed.data.customerPhone,
    serviceId: parsed.data.serviceId,
    preferredDate: new Date(parsed.data.preferredDate),
    preferredTimeWindow: parsed.data.preferredTimeWindow,
    stylistId: parsed.data.stylistId,
    customerId: parsed.data.customerId,
  })
  if (!result.success) return errorResponse(result.error, 400)
  return json({ waitlistEntry: result.data }, 201)
}
