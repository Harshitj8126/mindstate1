import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { z } from "zod"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const folders = await db.knowledgeFolder.findMany({
    where: { tenantId: ctx.tenant.id },
    orderBy: { createdAt: "asc" },
    include: { _count: { select: { documents: true } } },
  })
  return json({ folders })
}

const folderSchema = z.object({
  name: z.string().min(2).max(50),
  description: z.string().optional(),
  color: z.string().optional(),
  icon: z.string().optional(),
  chatbotId: z.string().optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const body = await req.json().catch(() => ({}))
  const parsed = folderSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  const folder = await db.knowledgeFolder.create({
    data: {
      ...parsed.data,
      tenantId: ctx.tenant.id,
    },
  })
  return json({ folder }, 201)
}
