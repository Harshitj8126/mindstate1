import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { listAllKnowledge } from "@/lib/kb-service"

export const runtime = "nodejs"
export const maxDuration = 30

// GET /api/v1/kb/knowledge
//
// Unified list of ALL knowledge base content (Q&A pairs + documents) for
// the tenant (Phase 4 requirement 5). The owner sees ONE list of "what the
// chatbot knows", not two separate document/Q&A tabs.
//
// Each item has:
//   - type: "qa" | "document"
//   - id, title (question or originalName), preview (answer or first 200 chars)
//   - source: "manual" | "self_learning" | "upload"
//   - status: "active" | "inactive" (Q&A) or "processing" | "active" | "error" (document)
//   - chatbotId, folderId, folderName, fileType, chunkCount, pageCount (documents)
//   - createdAt, lastModifiedAt
//
// Query params:
//   - search: substring match against question/answer/originalName/content
//   - type: "qa" | "document" (default: both)
//   - source: filter by source
//   - chatbotId: filter by chatbot
//   - page, pageSize: pagination (default 1, 20; max 100)
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const url = new URL(req.url)
  const search = url.searchParams.get("search") || undefined
  const typeParam = url.searchParams.get("type")
  const type = typeParam === "qa" || typeParam === "document" ? typeParam : undefined
  const source = url.searchParams.get("source") || undefined
  const chatbotId = url.searchParams.get("chatbotId") || undefined
  const page = parseInt(url.searchParams.get("page") || "1", 10)
  const pageSize = parseInt(url.searchParams.get("pageSize") || "20", 10)
  const result = await listAllKnowledge(ctx.tenant.id, {
    search, type, source, chatbotId, page, pageSize,
  })
  return json(result)
}
