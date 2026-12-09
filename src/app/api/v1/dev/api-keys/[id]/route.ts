import { NextRequest } from "next/server"
import { errorResponse, json } from "@/lib/api-helpers"
import { requireDevAccess } from "@/lib/dev-access"
import { revokeApiKey } from "@/lib/api-key-service"

export const runtime = "nodejs"
export const maxDuration = 10

// DELETE /api/v1/dev/api-keys/[id] — revoke an API key.
// Sets isActive=false. The hash stays in the DB (for audit history) but the
// key will no longer authenticate. The next request with the revoked key
// gets a 401 (verifyApiKey returns null for isActive=false rows).

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await requireDevAccess(req, "webhooks:write")
  if (guard.error) return guard.error
  const ctx = guard.ctx!

  const { id } = await params
  try {
    await revokeApiKey(ctx.tenant.id, id)
    return json({ revoked: true })
  } catch (e: any) {
    return errorResponse(e?.message || "Failed to revoke API key", 400)
  }
}
