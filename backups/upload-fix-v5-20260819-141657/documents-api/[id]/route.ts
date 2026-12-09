import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { invalidateTenantCache } from "@/lib/retrieval"

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  const doc = await db.knowledgeDocument.findFirst({ where: { id, tenantId: ctx.tenant.id } })
  if (!doc) return errorResponse("Document not found", 404)

  // Deleting the document cascades to chunks
  await db.knowledgeDocument.delete({ where: { id } })

  // Invalidate query cache for this tenant
  invalidateTenantCache(ctx.tenant.id)

  return json({ success: true })
}
