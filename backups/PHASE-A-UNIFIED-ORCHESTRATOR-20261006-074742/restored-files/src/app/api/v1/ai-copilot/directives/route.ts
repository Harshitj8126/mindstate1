import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { listOwnerDirectives, createOwnerDirective } from "@/lib/ai-copilot-service"
export const runtime = "nodejs"

const CATEGORIES = [
  "time_restriction",
  "customer_handling",
  "upsell",
  "frequency_cap",
  "scope_limit",
  "persona",
  "other",
] as const

// ─── GET /api/v1/ai-copilot/directives ──────────────────────────────────────
// List active owner directives.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const sp = req.nextUrl.searchParams
  const includeInactive = sp.get("includeInactive") === "true"
  try {
    const directives = await listOwnerDirectives(ctx.tenant.id, includeInactive)
    return json({ directives, total: directives.length })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to list directives", 500)
  }
}

const createSchema = z.object({
  directive: z.string().min(1, "directive is required").max(500),
  category: z.enum(CATEGORIES),
  isHardLimit: z.boolean().optional(),
  rule: z.record(z.string(), z.unknown()).optional(),
})

// ─── POST /api/v1/ai-copilot/directives ─────────────────────────────────────
// Create a new owner directive.
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any
  try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = createSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  try {
    const directive = await createOwnerDirective(
      ctx.tenant.id,
      ctx.user.id,
      parsed.data.directive,
      parsed.data.category,
      parsed.data.isHardLimit ?? false,
      parsed.data.rule,
    )
    return json({ directive }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to create directive", 500)
  }
}
