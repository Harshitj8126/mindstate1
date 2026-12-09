import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/salon/customers?search=...&tag=...&limit=...
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "salon") return errorResponse("Salon module only", 403)

  const search = req.nextUrl.searchParams.get("search")
  const tag = req.nextUrl.searchParams.get("tag")
  const limit = Math.min(Number(req.nextUrl.searchParams.get("limit") || "50"), 200)

  const where: any = { tenantId: ctx.tenant.id }
  if (search) {
    where.OR = [
      { name: { contains: search } },
      { phone: { contains: search } },
      { email: { contains: search } },
    ]
  }
  // Tag filtering requires JSON parse — done in JS below

  let customers = await db.salonCustomer.findMany({
    where,
    orderBy: { lastVisitAt: "desc" },
    take: limit,
  })

  if (tag) {
    customers = customers.filter(c => {
      const tags = c.tags ? JSON.parse(c.tags) : []
      return Array.isArray(tags) && tags.includes(tag)
    })
  }

  return json({ customers, count: customers.length })
}

const customerSchema = z.object({
  phone: z.string().min(6),
  name: z.string().optional().nullable(),
  email: z.string().email().optional().nullable(),
  birthday: z.string().optional().nullable(),
  gender: z.string().optional().nullable(),
  tags: z.array(z.string()).optional(),
  notes: z.string().optional().nullable(),
  preferredStylistId: z.string().optional().nullable(),
})

// POST /api/v1/salon/customers — create or upsert a customer
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "salon") return errorResponse("Salon module only", 403)

  const body = await req.json().catch(() => ({}))
  const parsed = customerSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  const existing = await db.salonCustomer.findUnique({
    where: { tenantId_phone: { tenantId: ctx.tenant.id, phone: parsed.data.phone } },
  })

  if (existing) {
    // Update missing fields
    const updated = await db.salonCustomer.update({
      where: { id: existing.id },
      data: {
        name: parsed.data.name || existing.name,
        email: parsed.data.email || existing.email,
        birthday: parsed.data.birthday ? new Date(parsed.data.birthday) : existing.birthday,
        gender: parsed.data.gender || existing.gender,
        tags: parsed.data.tags ? JSON.stringify(parsed.data.tags) : existing.tags,
        notes: parsed.data.notes || existing.notes,
        preferredStylistId: parsed.data.preferredStylistId || existing.preferredStylistId,
      },
    })
    return json({ customer: updated })
  }

  const customer = await db.salonCustomer.create({
    data: {
      tenantId: ctx.tenant.id,
      phone: parsed.data.phone,
      name: parsed.data.name || null,
      email: parsed.data.email || null,
      birthday: parsed.data.birthday ? new Date(parsed.data.birthday) : null,
      gender: parsed.data.gender || null,
      tags: parsed.data.tags ? JSON.stringify(parsed.data.tags) : null,
      notes: parsed.data.notes || null,
      preferredStylistId: parsed.data.preferredStylistId || null,
    },
  })
  return json({ customer }, 201)
}
