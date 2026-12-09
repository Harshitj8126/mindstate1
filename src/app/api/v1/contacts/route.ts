import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { listContacts } from "@/lib/contact-service"

// GET /api/v1/contacts
//
// Top-level alias for /api/v1/inbox/contacts — lists contacts for the
// tenant with search + label filters. Server-side scope enforcement on
// the linked conversations. Phone numbers masked per the calling user's
// scope.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const sp = req.nextUrl.searchParams
  const result = await listContacts(ctx, {
    search: sp.get("search") || undefined,
    labelId: sp.get("labelId") || undefined,
    page: parseInt(sp.get("page") || "1"),
    pageSize: parseInt(sp.get("pageSize") || "20"),
  })
  return json(result)
}
