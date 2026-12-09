import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getContact, updateContact } from "@/lib/contact-service"

// GET /api/v1/contacts/[id]
//
// Top-level alias for /api/v1/inbox/contacts/[id] — full contact detail
// with linked conversations (filtered through the calling user's scope).
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  const contact = await getContact(ctx, id)
  if (!contact) return errorResponse("Contact not found", 404)
  return json({ contact })
}

// PATCH /api/v1/contacts/[id]
//
// Updates contact fields (name, phone, email, handle, notes, customFields).
// Phone numbers masked per the calling user's scope on the returned object.
export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  const body = await req.json().catch(() => ({}))
  try {
    const updated = await updateContact(ctx, id, {
      name: body.name,
      phone: body.phone,
      email: body.email,
      handle: body.handle,
      notes: body.notes,
      customFields: body.customFields,
      avatarUrl: body.avatarUrl,
    })
    return json({ contact: updated })
  } catch (e: any) {
    const msg = e.message || "Failed to update contact"
    const status = /not found/i.test(msg) ? 404 : 400
    return errorResponse(msg, status)
  }
}
