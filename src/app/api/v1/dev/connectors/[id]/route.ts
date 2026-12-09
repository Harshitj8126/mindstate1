import { NextRequest } from "next/server"
import { errorResponse, json } from "@/lib/api-helpers"
import { requireDevAccess } from "@/lib/dev-access"
import { deleteConnector } from "@/lib/connector-service"

export const runtime = "nodejs"
export const maxDuration = 10

// DELETE /api/v1/dev/connectors/[id] — delete a connector.
// Any automation rule that referenced the connector will start returning
// { ok: false, reason: "Connector not found or inactive" } from the
// send_to_connector action — the rule itself is not modified.

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await requireDevAccess(req, "webhooks:write")
  if (guard.error) return guard.error
  const ctx = guard.ctx!

  const { id } = await params
  try {
    await deleteConnector(ctx.tenant.id, id)
    return json({ deleted: true })
  } catch (e: any) {
    return errorResponse(e?.message || "Failed to delete connector", 400)
  }
}
