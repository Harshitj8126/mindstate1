import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"
import {
  listTenantMemories,
  updateTenantSkillMemory,
  deleteTenantMemory,
} from "@/lib/copilot/context-builder"

export const runtime = "nodejs"

// ─── GET /api/v1/ai-copilot/memory ──────────────────────────────────────────
// List tenant-isolated Central Memory entries + self-learning pair summary.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  try {
    const [memories, learningCount] = await Promise.all([
      listTenantMemories(ctx.tenant.id),
      db.copilotLearningPair.count({ where: { tenantId: ctx.tenant.id } }).catch(() => 0),
    ])
    return json({ memories, total: memories.length, learningPairsCount: learningCount })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to list memories", 500)
  }
}

const upsertSchema = z.object({
  skillSlug: z.string().min(1, "skillSlug is required"),
  facts: z.record(z.string(), z.unknown()),
  meta: z
    .object({
      layer: z.enum(["organization", "module", "preference", "insight"]).optional(),
      module: z.string().optional(),
      verified: z.boolean().optional(),
      expiresAt: z.string().nullable().optional(),
    })
    .optional(),
})

// ─── PUT /api/v1/ai-copilot/memory ──────────────────────────────────────────
// Update or add durable facts for a tenant memory entry.
export async function PUT(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any
  try {
    body = await req.json()
  } catch {
    return errorResponse("Invalid JSON", 422)
  }
  const parsed = upsertSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }
  try {
    const toolExists = await db.copilotTool.findUnique({
      where: { slug: parsed.data.skillSlug },
      select: { slug: true },
    })
    if (!toolExists) {
      return errorResponse(`Unknown skillSlug '${parsed.data.skillSlug}'`, 422)
    }
    await updateTenantSkillMemory(ctx.tenant.id, parsed.data.skillSlug, parsed.data.facts, {
      ...parsed.data.meta,
      updatedBy: ctx.user.id,
      verified: parsed.data.meta?.verified ?? true,
    })
    const memories = await listTenantMemories(ctx.tenant.id)
    return json({ memories })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to update memory", 500)
  }
}

// ─── DELETE /api/v1/ai-copilot/memory?skillSlug=... ─────────────────────────
// Delete a tenant-isolated memory entry.
export async function DELETE(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const skillSlug = req.nextUrl.searchParams.get("skillSlug")
  if (!skillSlug) return errorResponse("skillSlug query parameter is required", 422)
  try {
    const deleted = await deleteTenantMemory(ctx.tenant.id, skillSlug)
    if (!deleted) return errorResponse("Memory entry not found", 404)
    return json({ deleted: true, skillSlug })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to delete memory", 500)
  }
}
