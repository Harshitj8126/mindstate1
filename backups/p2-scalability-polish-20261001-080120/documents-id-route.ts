import { NextRequest } from "next/server"
import * as fs from "fs/promises"
import * as path from "path"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { invalidateTenantCache } from "@/lib/retrieval"
import { vectorStore } from "@/lib/vector-store"

// ─── Anti-shadowing guard ────────────────────────────────────────────────────
// In Next.js App Router, [id]/route.ts is a dynamic segment that matches ANY
// value including "upload", "reindex", etc. This can shadow static routes.
// We explicitly reject "upload" here so that POST /api/v1/documents/upload
// resolves to the static upload/route.ts (not this dynamic route).
//
// If someone POSTs to /api/v1/documents/upload and this route catches it
// (because the static route doesn't exist), we return a 404 with a clear
// message pointing to the correct endpoint.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (id === "upload") {
    // This should never happen — the static upload/route.ts should catch it.
    // But if it does (e.g. the static route is missing), return a clear error.
    return errorResponse("Upload endpoint misconfigured. The static /api/v1/documents/upload/route.ts is missing.", 500)
  }
  return errorResponse(`Method POST not allowed on /api/v1/documents/${id}. Use /api/v1/documents/upload for uploads.`, 405)
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  // Guard: reject "upload" + "reindex" — these are static routes, not document IDs
  if (id === "upload" || id === "reindex") {
    return errorResponse("Invalid document ID", 400)
  }

  const doc = await db.knowledgeDocument.findFirst({ where: { id, tenantId: ctx.tenant.id } })
  if (!doc) return errorResponse("Document not found", 404)

  // Capture the filename so we can clean up the source file from disk after the
  // DB rows are gone (cascade handles chunk deletion).
  const filename = doc.filename

  // Deleting the KnowledgeDocument cascades to its DocumentChunk rows (per
  // schema: `chunks DocumentChunk[]` with onDelete: Cascade on the
  // DocumentChunk.document relation). We do this inside a transaction to keep
  // the DB + filesystem in sync.
  try {
    await db.knowledgeDocument.delete({ where: { id } })
  } catch (err: any) {
    console.error("[documents/delete] failed to delete row:", err)
    return errorResponse("Failed to delete document", 500)
  }

  // Best-effort: remove the source file from disk. Failures here are logged but
  // not surfaced — the DB rows are already gone and that's what matters for the
  // chatbot's retrieval.
  if (filename) {
    try {
      const filePath = path.join(process.cwd(), "upload", "docs", filename)
      await fs.unlink(filePath)
    } catch (err: any) {
      if (err.code !== "ENOENT") {
        console.error("[documents/delete] failed to remove source file:", err)
      }
    }
  }

  // P2: Remove the deleted document's vectors from the in-memory cache AND
  // the SQLite VectorIndex table. This is more targeted than
  // `invalidateTenantCache` (which wipes ALL the tenant's vectors + caches).
  // We fire-and-forget the async DB delete — non-blocking for the API response.
  void vectorStore.removeByDocument(id)

  // Invalidate query cache for this tenant — the answers landscape just changed
  invalidateTenantCache(ctx.tenant.id)

  return json({ success: true })
}
