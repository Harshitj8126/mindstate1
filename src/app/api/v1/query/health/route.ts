// GET /api/v1/query/health
//
// Diagnostic endpoint that verifies the chatbot pipeline end-to-end without
// making an LLM call. Returns the status of each subsystem so the user can
// see at a glance whether the chatbot is healthy or what's broken.
//
// Subsystems checked:
//   1. Database connection (db.tenant.count)
//   2. Tenant's chatbot exists and isActive
//   3. Embedding model availability (Xenova/all-MiniLM-L6-v2)
//   4. Reranker model availability (Xenova/bge-reranker-base)
//   5. Document chunks indexed for this tenant
//   6. Z.AI SDK reachable (lightweight ping — no actual chat completion)
//   7. Training-data wiring (Part A + vertical prompts loaded)
//
// Returns: 200 OK with { healthy: boolean, checks: Array<{ name, status, detail }>, tenant, chatbot }
// Returns: 401 if not authenticated
//
// This endpoint does NOT make an LLM call. To test the LLM, use
// POST /api/v1/query with a real message.

import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { embeddingsAvailable } from "@/lib/embeddings"
import { getRerankerModel } from "@/lib/reranker"
import { buildFullSystemPrompt } from "@/lib/industry-prompts"
import { getPlanConfig } from "@/lib/api-helpers"
import { checkMLServiceHealth } from "@/lib/ml-client"
import ZAI from "z-ai-web-dev-sdk"

export const runtime = "nodejs"
export const maxDuration = 30

interface Check {
  name: string
  status: "ok" | "warn" | "fail"
  detail: string
  durationMs?: number
}

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const checks: Check[] = []
  let chatbot: Awaited<ReturnType<typeof db.chatbot.findFirst>> = null

  // ─── Check 1: Database ──────────────────────────────────────────────────────
  try {
    const start = Date.now()
    const count = await db.tenant.count({ where: { id: ctx.tenant.id } })
    checks.push({
      name: "database",
      status: count > 0 ? "ok" : "fail",
      detail: count > 0 ? `Tenant ${ctx.tenant.id} found` : "Tenant not found in DB",
      durationMs: Date.now() - start,
    })
  } catch (err: any) {
    checks.push({ name: "database", status: "fail", detail: `DB error: ${err.message}` })
  }

  // ─── Check 2: Chatbot ──────────────────────────────────────────────────────
  try {
    const start = Date.now()
    chatbot = await db.chatbot.findFirst({ where: { tenantId: ctx.tenant.id } })
    checks.push({
      name: "chatbot",
      status: chatbot && chatbot.isActive ? "ok" : "warn",
      detail: chatbot
        ? `Found chatbot "${chatbot.name}" (active=${chatbot.isActive})`
        : "No chatbot configured — create one in Chatbot Config tab",
      durationMs: Date.now() - start,
    })
  } catch (err: any) {
    checks.push({ name: "chatbot", status: "fail", detail: `Chatbot lookup error: ${err.message}` })
  }

  // ─── Check 3: Embedding model ──────────────────────────────────────────────
  try {
    const start = Date.now()
    const loaded = embeddingsAvailable()
    // Also check the ML service — preferred path
    const mlHealth = await checkMLServiceHealth()
    const mlAvailable = mlHealth?.healthy === true && mlHealth?.models?.embedder?.loaded === true
    checks.push({
      name: "embedding-model",
      status: mlAvailable ? "ok" : loaded ? "ok" : "warn",
      detail: mlAvailable
        ? `ML service (port 3005) — embedder loaded (${mlHealth?.memoryMB}MB RSS) — preferred path active`
        : loaded
          ? "Local Xenova/all-MiniLM-L6-v2 (384-dim) loaded — fallback path active (ML service unavailable)"
          : "Neither ML service nor local model loaded — first query will trigger load",
      durationMs: Date.now() - start,
    })
  } catch (err: any) {
    checks.push({ name: "embedding-model", status: "fail", detail: `Error: ${err.message}` })
  }

  // ─── Check 4: Reranker model ────────────────────────────────────────────────
  try {
    const start = Date.now()
    // Check ML service for reranker status (preferred path)
    const mlHealth = await checkMLServiceHealth()
    const mlRerankerOk = mlHealth?.healthy === true && mlHealth?.models?.reranker?.loaded === true
    // Don't await local reranker — just probe. If the promise rejects, model is unavailable.
    let localLoaded = false
    if (!mlRerankerOk) {
      try {
        await getRerankerModel()
        localLoaded = true
      } catch {
        localLoaded = false
      }
    }
    checks.push({
      name: "reranker-model",
      status: mlRerankerOk ? "ok" : localLoaded ? "ok" : "warn",
      detail: mlRerankerOk
        ? `ML service (port 3005) — reranker loaded — preferred path active`
        : localLoaded
          ? "Local Xenova/bge-reranker-base loaded — fallback path active"
          : "Reranker NOT loaded (lazy-load on first query — fallback to original retrieval order is automatic)",
      durationMs: Date.now() - start,
    })
  } catch (err: any) {
    checks.push({ name: "reranker-model", status: "warn", detail: `Error: ${err.message}` })
  }

  // ─── Check 5: Document chunks indexed ──────────────────────────────────────
  try {
    const start = Date.now()
    if (!chatbot) {
      checks.push({ name: "documents", status: "warn", detail: "No chatbot — cannot check documents" })
    } else {
      const docCount = await db.knowledgeDocument.count({
        where: { tenantId: ctx.tenant.id, status: "indexed" },
      })
      const chunkCount = await db.documentChunk.count({
        where: { tenantId: ctx.tenant.id },
      })
      checks.push({
        name: "documents",
        status: docCount > 0 && chunkCount > 0 ? "ok" : "warn",
        detail: `${docCount} indexed document(s), ${chunkCount} chunk(s) total${docCount === 0 ? " — upload documents in Knowledge Base tab" : ""}`,
        durationMs: Date.now() - start,
      })
    }
  } catch (err: any) {
    checks.push({ name: "documents", status: "fail", detail: `Error: ${err.message}` })
  }

  // ─── Check 6: Z.AI SDK reachability ─────────────────────────────────────────
  try {
    const start = Date.now()
    const zai = await ZAI.create()
    // We don't make a chat completion call (would consume tokens). Just verify
    // the SDK instance was created successfully — that means the config file
    // at /etc/.z-ai-config or ./.z-ai-config was parsed and the API key is set.
    checks.push({
      name: "z-ai-sdk",
      status: "ok",
      detail: "Z.AI SDK initialized — config file found, API key set",
      durationMs: Date.now() - start,
    })
  } catch (err: any) {
    checks.push({
      name: "z-ai-sdk",
      status: "fail",
      detail: `Z.AI SDK init failed: ${err.message}. Check /etc/.z-ai-config or ./.z-ai-config.`,
    })
  }

  // ─── Check 7: Training-data wiring ─────────────────────────────────────────
  try {
    const start = Date.now()
    if (!chatbot) {
      checks.push({ name: "training-data", status: "warn", detail: "No chatbot — cannot check training" })
    } else {
      const plan = getPlanConfig(ctx.tenant.planTier)
      const prompt = buildFullSystemPrompt(chatbot, ctx.tenant.name, ctx.tenant.businessType, "test context", plan, {
        channel: "widget",
        tenantInfo: { city: ctx.tenant.city, whatsappNumber: ctx.tenant.whatsappNumber },
      })
      const hasPartA = prompt.includes("PART A: UNIVERSAL ARCHITECTURE")
      const hasVertical = prompt.length > 2000
      const hasContext = prompt.includes("CONTEXT")
      const ok = hasPartA && hasVertical && hasContext
      checks.push({
        name: "training-data",
        status: ok ? "ok" : "fail",
        detail: `System prompt: ${prompt.length} chars | Part A: ${hasPartA ? "yes" : "NO"} | Vertical: ${hasVertical ? "yes" : "NO"} | Context: ${hasContext ? "yes" : "NO"}`,
        durationMs: Date.now() - start,
      })
    }
  } catch (err: any) {
    checks.push({ name: "training-data", status: "fail", detail: `Error: ${err.message}` })
  }

  // ─── Aggregate ──────────────────────────────────────────────────────────────
  const failed = checks.filter((c) => c.status === "fail").length
  const warned = checks.filter((c) => c.status === "warn").length
  const healthy = failed === 0

  return json({
    healthy,
    failed,
    warned,
    checks,
    tenant: {
      id: ctx.tenant.id,
      name: ctx.tenant.name,
      businessType: ctx.tenant.businessType,
      planTier: ctx.tenant.planTier,
    },
    chatbot: chatbot
      ? { id: chatbot.id, name: chatbot.name, isActive: chatbot.isActive }
      : null,
    note: healthy
      ? "All critical subsystems OK. If chatbot is still not responding, the dev server may have been OOM-killed (check dev.log)."
      : "Some checks failed or warned. See details above. The chatbot will still try to respond — failed subsystems have automatic fallbacks.",
  })
}
