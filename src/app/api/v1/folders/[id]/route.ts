import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { z } from "zod"

const updateSchema = z.object({
  name: z.string().optional(),
  description: z.string().optional(),
  color: z.string().optional(),
  icon: z.string().optional(),
})

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  const body = await req.json().catch(() => ({}))
  const parsed = updateSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  const existing = await db.knowledgeFolder.findFirst({ where: { id, tenantId: ctx.tenant.id } })
  if (!existing) return errorResponse("Folder not found", 404)

  const folder = await db.knowledgeFolder.update({ where: { id }, data: parsed.data })
  return json({ folder })
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  const existing = await db.knowledgeFolder.findFirst({ where: { id, tenantId: ctx.tenant.id } })
  if (!existing) return errorResponse("Folder not found", 404)

  // Unlink documents from this folder (set folderId to null), then delete folder
  await db.knowledgeDocument.updateMany({
    where: { folderId: id },
    data: { folderId: null },
  })
  await db.knowledgeFolder.delete({ where: { id } })
  return json({ success: true })
}
