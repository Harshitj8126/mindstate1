import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { z } from "zod"

const updateSchema = z.object({
  clientName: z.string().min(1).optional(),
  clientType: z.enum([
    "restaurant", "medical_store", "retail", "salon", "electronics",
    "auto_service", "travel", "real_estate", "agency",
  ]).optional(),
  contactName: z.string().min(1).optional(),
  contactEmail: z.string().email().optional(),
  contactPhone: z.string().min(6).optional(),
  planTier: z.enum(["starter", "growth", "professional", "business"]).optional(),
  monthlyFee: z.number().min(0).optional(),
  costPrice: z.number().min(0).optional(),
  status: z.enum(["active", "trial", "churned", "suspended"]).optional(),
  startDate: z.string().optional(),
  endDate: z.string().optional().nullable(),
  chatbotId: z.string().optional().nullable(),
  notes: z.string().optional().nullable(),
})

// ─── GET /api/v1/agency/clients/[id] ────────────────────────────────────────
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  if (ctx.tenant.businessType !== "agency") {
    return errorResponse("Agency module is only available for reseller / agency businesses", 403)
  }

  const client = await db.agencyClient.findFirst({
    where: { id, tenantId: ctx.tenant.id },
  })
  if (!client) return errorResponse("Client not found", 404)

  return json({ client })
}

// ─── PATCH /api/v1/agency/clients/[id] ──────────────────────────────────────
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  if (ctx.tenant.businessType !== "agency") {
    return errorResponse("Agency module is only available for reseller / agency businesses", 403)
  }

  const body = await req.json().catch(() => ({}))
  const parsed = updateSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  const existing = await db.agencyClient.findFirst({ where: { id, tenantId: ctx.tenant.id } })
  if (!existing) return errorResponse("Client not found", 404)

  // Contact email uniqueness check
  if (parsed.data.contactEmail && parsed.data.contactEmail !== existing.contactEmail) {
    const conflict = await db.agencyClient.findFirst({
      where: { tenantId: ctx.tenant.id, contactEmail: parsed.data.contactEmail, NOT: { id } },
    })
    if (conflict) return errorResponse("Another client already uses this contact email", 409)
  }

  const { startDate, endDate, chatbotId, notes, ...rest } = parsed.data
  const data: any = { ...rest }

  // Recompute margin if either monthlyFee or costPrice changes
  const newFee = parsed.data.monthlyFee !== undefined ? parsed.data.monthlyFee : existing.monthlyFee
  const newCost = parsed.data.costPrice !== undefined ? parsed.data.costPrice : existing.costPrice
  if (parsed.data.monthlyFee !== undefined || parsed.data.costPrice !== undefined) {
    data.monthlyFee = newFee
    data.costPrice = newCost
    data.margin = newFee - newCost
  }

  // When status flips to "churned" or "suspended" without an explicit endDate, stamp endDate=now
  if (parsed.data.status === "churned" && !existing.endDate && parsed.data.endDate === undefined) {
    data.endDate = new Date()
  }
  // Reactivation: clear endDate when client returns to active/trial
  if ((parsed.data.status === "active" || parsed.data.status === "trial") && parsed.data.endDate === null) {
    data.endDate = null
  }

  if (startDate !== undefined) data.startDate = new Date(startDate)
  if (endDate !== undefined) data.endDate = endDate ? new Date(endDate) : null
  if (chatbotId !== undefined) data.chatbotId = chatbotId || null
  if (notes !== undefined) data.notes = notes || null

  const client = await db.agencyClient.update({ where: { id }, data })

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "agency_client_updated",
    properties: {
      clientId: id,
      clientName: client.clientName,
      prevStatus: existing.status,
      newStatus: parsed.data.status || existing.status,
      prevFee: existing.monthlyFee,
      newFee: client.monthlyFee,
      prevMargin: existing.margin,
      newMargin: client.margin,
    },
  })
  return json({ client })
}

// ─── DELETE /api/v1/agency/clients/[id] ─────────────────────────────────────
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  if (ctx.tenant.businessType !== "agency") {
    return errorResponse("Agency module is only available for reseller / agency businesses", 403)
  }

  const existing = await db.agencyClient.findFirst({ where: { id, tenantId: ctx.tenant.id } })
  if (!existing) return errorResponse("Client not found", 404)

  await db.agencyClient.delete({ where: { id } })
  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "agency_client_deleted",
    properties: {
      clientId: id,
      clientName: existing.clientName,
      clientType: existing.clientType,
      monthlyFee: existing.monthlyFee,
    },
  })
  return json({ success: true })
}
