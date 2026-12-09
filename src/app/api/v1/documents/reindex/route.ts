import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { reindexAllDocuments } from "@/lib/document-extraction"
import { embeddingsAvailable } from "@/lib/embeddings"

export const runtime = "nodejs"
export const maxDuration = 300 // 5 min — large tenants may have many chunks

// POST /api/v1/documents/reindex
//
// Backfills 384-dim all-MiniLM-L6-v2 embeddings for any DocumentChunk rows
// that don't have one yet (e.g. uploaded before the embedding model loaded,
// or before Phase 2 of the RAG upgrade shipped). Idempotent: chunks that
// already have an embedding are skipped.
//
// Returns: { summary: { totalChunks, alreadyEmbedded, newlyEmbedded, failed, durationMs } }
//
// This endpoint is safe to call multiple times. Each call processes the
// tenant's chunks in batches and updates the in-memory vector store on the
// fly, so new embeddings are immediately searchable.
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  if (!embeddingsAvailable()) {
    return errorResponse(
      "Embedding model is still loading (cold start can take 5-10s). Please retry in a few seconds.",
      503,
    )
  }

  const summary = await reindexAllDocuments(ctx.tenant.id)
  return json({ summary })
}
