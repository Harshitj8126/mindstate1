// GET /api/v1/rag/health
//
// P2.9: RAG pipeline status endpoint. Returns the health of each subsystem
// so the dashboard can show a "RAG Status" indicator:
//   - green = everything working (embeddings + reranker + caches warmed)
//   - yellow = embeddings degraded (BM25 fallback active, dense retrieval off)
//   - red = no embeddings + no chunks (chatbot has nothing to retrieve from)
//
// Returns:
//   200 OK with:
//   {
//     embeddingsAvailable: bool,
//     rerankerAvailable: bool,
//     vectorStoreSize: number,        // in-memory cache size (chunks loaded)
//     bm25CacheSize: number,          // per-tenant+chatbot BM25 stats cache
//     semanticCacheSize: number,      // total entries across all tenants
//     semanticCacheThreshold: number, // 0.88 (P2.5)
//     retrieverTopK: number,          // 8 (P2.6)
//     mlServiceReachable: bool,       // ML mini-service on port 3005
//     totalChunks: number,            // total DocumentChunk rows in the DB
//     totalEmbeddings: number,        // chunks WITH an embedding (non-null)
//     totalVectorIndexRows: number,   // P2.1: VectorIndex table row count
//     status: "green" | "yellow" | "red",
//     checks: Array<{ name, status, detail }>,
//     tenant: { id, name, businessType }  // for context
//   }
//   401 if not authenticated
//
// This endpoint does NOT make an LLM call or compute embeddings. It just
// inspects in-memory cache sizes + does a quick DB count. Latency < 100ms.

import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { embeddingsAvailable, markMLServiceReachable } from "@/lib/embeddings"
import { rerankerAvailable, rerankerError_ } from "@/lib/reranker"
import { vectorStore } from "@/lib/vector-store"
import { semanticCache } from "@/lib/semantic-cache"
import { bm25StatsCacheSize } from "@/lib/retrieval"
import { checkMLServiceHealth } from "@/lib/ml-client"

export const runtime = "nodejs"
export const maxDuration = 10

interface Check {
  name: string
  status: "ok" | "warn" | "fail"
  detail: string
}

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const checks: Check[] = []
  const start = Date.now()

  // ─── 1. Embeddings availability ────────────────────────────────────────────
  const embAvail = embeddingsAvailable()
  checks.push({
    name: "embeddings",
    status: embAvail ? "ok" : "warn",
    detail: embAvail
      ? "Embedding model loaded (Xenova/all-MiniLM-L6-v2 384-dim) — dense retrieval active"
      : "Embedding model NOT loaded — dense retrieval disabled, BM25 fallback active",
  })

  // ─── 2. ML service reachability ─────────────────────────────────────────────
  let mlReachable = false
  let mlMemoryMB: number | null = null
  try {
    const health = await checkMLServiceHealth()
    if (health?.healthy) {
      mlReachable = true
      mlMemoryMB = health.memoryMB
      markMLServiceReachable()
    }
  } catch {
    // ignore — mlReachable stays false
  }
  checks.push({
    name: "ml-service",
    status: mlReachable ? "ok" : "warn",
    detail: mlReachable
      ? `ML mini-service healthy on port 3005 (${mlMemoryMB}MB RSS)`
      : "ML mini-service unreachable on port 3005 — falling back to in-process embeddings",
  })

  // ─── 3. Reranker availability ──────────────────────────────────────────────
  const rerankAvail = rerankerAvailable()
  const rerankErr = rerankerError_()
  checks.push({
    name: "reranker",
    status: rerankAvail ? "ok" : "warn",
    detail: rerankAvail
      ? "Cross-encoder reranker loaded (Xenova/bge-reranker-base) — reranking active"
      : `Cross-encoder reranker NOT loaded${rerankErr ? ` (${rerankErr})` : ""} — using fusion scores directly`,
  })

  // ─── 4. Vector store (in-memory cache size + DB-backed count) ──────────────
  const vsCacheSize = vectorStore.size()
  let totalChunks = 0
  let totalEmbeddings = 0
  let totalVectorIndexRows = 0
  try {
    totalChunks = await db.documentChunk.count({
      where: { tenantId: ctx.tenant.id },
    })
    totalEmbeddings = await db.documentChunk.count({
      where: { tenantId: ctx.tenant.id, embedding: { not: null } },
    })
    totalVectorIndexRows = await db.vectorIndex.count({
      where: { tenantId: ctx.tenant.id },
    })
  } catch (err: any) {
    console.error("[rag/health] DB count failed:", err?.message)
  }
  checks.push({
    name: "vector-store",
    status: totalEmbeddings > 0 ? "ok" : totalChunks > 0 ? "warn" : "fail",
    detail: `${vsCacheSize} in-memory | ${totalEmbeddings}/${totalChunks} chunks embedded | ${totalVectorIndexRows} VectorIndex rows`,
  })

  // ─── 5. BM25 stats cache ────────────────────────────────────────────────────
  const bm25CacheSize = bm25StatsCacheSize()
  checks.push({
    name: "bm25-stats-cache",
    status: "ok",
    detail: `${bm25CacheSize} tenant+chatbot entries cached (computed once, reused)`,
  })

  // ─── 6. Semantic cache ──────────────────────────────────────────────────────
  const semStats = semanticCache.stats(ctx.tenant.id)
  const semTotal = semanticCache.totalEntries()
  const semThreshold = semanticCache.getThreshold()
  checks.push({
    name: "semantic-cache",
    status: "ok",
    detail: `${semStats.tenantEntries} entries for this tenant | ${semTotal} total across all tenants | threshold=${semThreshold}`,
  })

  // ─── 7. Document chunks for this tenant ─────────────────────────────────────
  checks.push({
    name: "tenant-chunks",
    status: totalChunks > 0 ? "ok" : "warn",
    detail: totalChunks > 0
      ? `${totalChunks} chunks indexed (${totalEmbeddings} with embeddings)`
      : "No documents uploaded yet — chatbot has nothing to retrieve from",
  })

  // ─── Overall status: green / yellow / red ─────────────────────────────────
  //   green: embeddings + at least one chunk + caches warmed
  //   yellow: embeddings degraded (BM25 fallback) OR no chunks
  //   red: no embeddings AND no chunks (chatbot is non-functional for RAG)
  let overall: "green" | "yellow" | "red" = "green"
  if (totalChunks === 0 && totalVectorIndexRows === 0) {
    overall = "yellow"  // no docs uploaded — chatbot still works for greetings
  } else if (!embAvail && !mlReachable) {
    overall = "yellow"  // BM25 fallback active
  }
  if (!embAvail && !mlReachable && totalChunks === 0) {
    overall = "red"
  }

  return json({
    status: overall,
    embeddingsAvailable: embAvail,
    rerankerAvailable: rerankAvail,
    mlServiceReachable: mlReachable,
    vectorStoreSize: vsCacheSize,
    bm25CacheSize,
    semanticCacheSize: semTotal,
    semanticCacheTenantEntries: semStats.tenantEntries,
    semanticCacheThreshold: semThreshold,
    retrieverTopK: 8,  // P2.6
    totalChunks,
    totalEmbeddings,
    totalVectorIndexRows,
    checks,
    tenant: {
      id: ctx.tenant.id,
      name: ctx.tenant.name,
      businessType: ctx.tenant.businessType,
    },
    responseMs: Date.now() - start,
  })
}
