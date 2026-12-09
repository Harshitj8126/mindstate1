import { NextRequest } from "next/server"
import { errorResponse, json } from "@/lib/api-helpers"
import { requireDevAccess } from "@/lib/dev-access"
import { listContacts, updateContact } from "@/lib/contact-service"
import { z } from "zod"
import { db } from "@/lib/db"
import { sha256 } from "@/lib/auth"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/dev/contacts — list contacts.
export async function GET(req: NextRequest) {
  const guard = await requireDevAccess(req, "conversations:read")
  if (guard.error) return guard.error
  const ctx = guard.ctx!

  const sp = req.nextUrl.searchParams
  const result = await listContacts(ctx, {
    search: sp.get("search") || undefined,
    labelId: sp.get("labelId") || undefined,
    page: parseInt(sp.get("page") || "1", 10),
    pageSize: parseInt(sp.get("pageSize") || "20", 10),
  })
  return json(result)
}

// POST /api/v1/dev/contacts — create a contact.
// Body: { name?, phone?, email?, handle?, notes?, customFields? }
const postSchema = z.object({
  name: z.string().max(200).optional(),
  phone: z.string().max(50).optional(),
  email: z.string().email().max(200).optional(),
  handle: z.string().max(200).optional(),
  notes: z.string().max(5000).optional(),
  customFields: z.record(z.string(), z.any()).optional(),
})

export async function POST(req: NextRequest) {
  const guard = await requireDevAccess(req, "conversations:write")
  if (guard.error) return guard.error
  const ctx = guard.ctx!

  const body = await req.json().catch(() => ({}))
  const parsed = postSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }
  const { name, phone, email, handle, notes, customFields } = parsed.data
  if (!name && !phone && !email && !handle) {
    return errorResponse("At least one of name/phone/email/handle is required", 422)
  }

  // The Contact model has a unique customerIdentifierHash constraint. We
  // synthesize one from the phone (preferred) or email or handle.
  const identifier = phone || email || handle || name || `auto-${Date.now()}`
  const customerHash = sha256(identifier)
  // Check for existing contact with the same hash to avoid a unique
  // constraint violation.
  const existing = await db.contact.findUnique({
    where: { customerIdentifierHash: customerHash },
    select: { id: true, tenantId: true },
  })
  if (existing && existing.tenantId === ctx.tenant.id) {
    // Same tenant + same identifier — return the existing contact (idempotent).
    const detail = await db.contact.findUnique({
      where: { id: existing.id },
      select: {
        id: true, name: true, phone: true, email: true, handle: true,
        notes: true, customFields: true, createdAt: true,
      },
    })
    return json({ contact: detail, created: false })
  }
  if (existing && existing.tenantId !== ctx.tenant.id) {
    // Different tenant has the same hash — generate a unique one by salting
    // with the tenant id (a contact is per-tenant anyway, the hash is just
    // a stable internal handle).
    const saltedHash = sha256(`${ctx.tenant.id}:${identifier}`)
    const contact = await db.contact.create({
      data: {
        tenantId: ctx.tenant.id,
        customerIdentifierHash: saltedHash,
        name: name || null,
        phone: phone || null,
        email: email || null,
        handle: handle || null,
        notes: notes || null,
        customFields: customFields ? JSON.stringify(customFields) : null,
        lastSeenAt: new Date(),
      },
    })
    return json({ contact: { id: contact.id, name, phone, email, handle, notes, customFields }, created: true }, 201)
  }

  const contact = await db.contact.create({
    data: {
      tenantId: ctx.tenant.id,
      customerIdentifierHash: customerHash,
      name: name || null,
      phone: phone || null,
      email: email || null,
      handle: handle || null,
      notes: notes || null,
      customFields: customFields ? JSON.stringify(customFields) : null,
      lastSeenAt: new Date(),
    },
  })
  return json(
    {
      contact: {
        id: contact.id,
        name: contact.name,
        phone: contact.phone,
        email: contact.email,
        handle: contact.handle,
        notes: contact.notes,
        customFields,
      },
      created: true,
    },
    201,
  )
}

// PATCH /api/v1/dev/contacts — update a contact (body includes contactId).
const patchSchema = z.object({
  contactId: z.string(),
  name: z.string().max(200).nullable().optional(),
  phone: z.string().max(50).nullable().optional(),
  email: z.string().email().max(200).nullable().optional(),
  handle: z.string().max(200).nullable().optional(),
  notes: z.string().max(5000).nullable().optional(),
  customFields: z.record(z.string(), z.any()).nullable().optional(),
})

export async function PATCH(req: NextRequest) {
  const guard = await requireDevAccess(req, "conversations:write")
  if (guard.error) return guard.error
  const ctx = guard.ctx!

  const body = await req.json().catch(() => ({}))
  const parsed = patchSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }
  try {
    const result = await updateContact(ctx, parsed.data.contactId, {
      name: parsed.data.name,
      phone: parsed.data.phone,
      email: parsed.data.email,
      handle: parsed.data.handle,
      notes: parsed.data.notes,
      customFields: parsed.data.customFields,
    })
    return json({ contact: result })
  } catch (e: any) {
    return errorResponse(e?.message || "Failed to update contact", 400)
  }
}
