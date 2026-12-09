import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"

export const runtime = "nodejs"

// ─── GET /api/v1/ai-copilot/budget ──────────────────────────────────────────
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  try {
    const budget = await db.copilotTenantBudget.upsert({
      where: { tenantId: ctx.tenant.id },
      create: {
        tenantId: ctx.tenant.id,
        monthlyTokenCap: 500000,
        tokensUsedThisMonth: 0,
        failClosedVerticals: null,
      },
      update: {},
    })
    return json({ budget })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to load budget", 500)
  }
}

const patchSchema = z.object({
  monthlyTokenCap: z.number().int().min(10000).max(50000000).optional(),
  failClosedVerticals: z.string().nullable().optional(),
  resetUsage: z.boolean().optional(),
})

// ─── PATCH /api/v1/ai-copilot/budget ────────────────────────────────────────
export async function PATCH(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if ((ctx.user as any)?.role !== "owner") {
    return errorResponse("Only workspace owners can update Copilot budget settings", 403)
  }
  let body: any
  try {
    body = await req.json()
  } catch {
    return errorResponse("Invalid JSON", 422)
  }
  const parsed = patchSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }
  try {
    const data: Record<string, any> = {}
    if (typeof parsed.data.monthlyTokenCap === "number") {
      data.monthlyTokenCap = parsed.data.monthlyTokenCap
    }
    if (parsed.data.failClosedVerticals !== undefined) {
      data.failClosedVerticals = parsed.data.failClosedVerticals
    }
    if (parsed.data.resetUsage) {
      data.tokensUsedThisMonth = 0
      data.lastResetAt = new Date()
    }
    const budget = await db.copilotTenantBudget.upsert({
      where: { tenantId: ctx.tenant.id },
      create: {
        tenantId: ctx.tenant.id,
        monthlyTokenCap: parsed.data.monthlyTokenCap ?? 500000,
        tokensUsedThisMonth: 0,
        failClosedVerticals: parsed.data.failClosedVerticals ?? null,
      },
      update: data,
    })
    return json({ budget })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to update budget", 500)
  }
}
