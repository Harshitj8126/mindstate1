import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { createServiceRequest } from "@/lib/real-estate-crm"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/crm/service-requests?status=open&priority=urgent
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "real_estate") return errorResponse("CRM is only available for Real Estate businesses", 403)

  const status = req.nextUrl.searchParams.get("status")
  const priority = req.nextUrl.searchParams.get("priority")
  const where: any = { tenantId: ctx.tenant.id }
  if (status) where.status = status
  if (priority) where.priority = priority

  const requests = await db.crmServiceRequest.findMany({
    where, orderBy: [{ priority: "desc" }, { createdAt: "desc" }], take: 50,
  })
  return json({ serviceRequests: requests, count: requests.length })
}

const srSchema = z.object({
  bookingId: z.string().optional(),
  customerName: z.string().min(1), customerPhone: z.string().min(6),
  category: z.string().min(1), description: z.string().min(1),
  priority: z.string().optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "real_estate") return errorResponse("CRM is only available for Real Estate businesses", 403)

  const body = await req.json().catch(() => ({}))
  const parsed = srSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message, 422)

  const result = await createServiceRequest(ctx.tenant.id, parsed.data)
  if (!result.success) return errorResponse(result.error, 400)
  return json({ serviceRequest: result.data }, 201)
}
