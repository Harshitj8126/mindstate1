import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const docs = await db.knowledgeDocument.findMany({
    where: { tenantId: ctx.tenant.id },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      filename: true,
      originalName: true,
      fileType: true,
      status: true,
      chunkCount: true,
      pageCount: true,
      errorMessage: true,
      createdAt: true,
      chatbotId: true,
    },
  })
  return json({ documents: docs })
}
