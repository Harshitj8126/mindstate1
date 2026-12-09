import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { createLabel, listLabels, createContactLabel, listContactLabels } from "@/lib/label-service"

// GET /api/v1/labels
//
// Top-level alias for /api/v1/inbox/labels — lists all conversation + contact
// labels for the tenant. Returns both kinds in a single response so the
// frontend's label picker can render both conversation and contact labels
// from one request.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const kind = req.nextUrl.searchParams.get("kind") // "conversation" | "contact" | null (both)
  const [conversations, contacts] = await Promise.all([
    kind === "contact" ? Promise.resolve([]) : listLabels(ctx.tenant.id),
    kind === "conversation" ? Promise.resolve([]) : listContactLabels(ctx.tenant.id),
  ])
  return json({ labels: conversations, contactLabels: contacts })
}

// POST /api/v1/labels
// Body: { name: string, color?: string, kind?: "conversation" | "contact" }
//
// Creates a label. Defaults to conversation label; pass kind="contact" to
// create a contact label.
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const body = await req.json().catch(() => ({}))
  if (!body.name || typeof body.name !== "string" || !body.name.trim()) {
    return errorResponse("name is required", 400)
  }
  const kind = body.kind === "contact" ? "contact" : "conversation"
  try {
    if (kind === "contact") {
      const label = await createContactLabel(ctx.tenant.id, body.name, body.color)
      return json({ label, kind: "contact" })
    }
    const label = await createLabel(ctx.tenant.id, body.name, body.color)
    return json({ label, kind: "conversation" })
  } catch (e: any) {
    if (e.message?.includes("already exists")) return errorResponse(e.message, 409)
    return errorResponse(e.message || "Failed to create label", 400)
  }
}
