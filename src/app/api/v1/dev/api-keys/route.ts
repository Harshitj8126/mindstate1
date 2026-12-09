import { NextRequest } from "next/server"
import { errorResponse, json } from "@/lib/api-helpers"
import { requireDevAccess } from "@/lib/dev-access"
import { listApiKeys, createApiKey, ALL_SCOPES, type ApiScope } from "@/lib/api-key-service"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 10

// GET /api/v1/dev/api-keys — list API keys (without the full key value).
// Returns the prefix + metadata only — the full key was shown ONCE on create.
export async function GET(req: NextRequest) {
  const guard = await requireDevAccess(req, "webhooks:read")
  if (guard.error) return guard.error
  const ctx = guard.ctx!

  const keys = await listApiKeys(ctx.tenant.id)
  return json({ apiKeys: keys, total: keys.length, availableScopes: ALL_SCOPES })
}

// POST /api/v1/dev/api-keys — create a new API key.
// Body: { name, scopes?, rateLimitPerMin? }
// Returns { apiKey, key } — the `key` field is the full plaintext key, shown
// ONCE. The caller MUST store it securely; there is no way to retrieve it
// again (the DB only stores the SHA-256 hash + the 8-char prefix).
const postSchema = z.object({
  name: z.string().min(1).max(120),
  scopes: z.array(z.string()).optional(),
  rateLimitPerMin: z.number().int().min(1).max(1000).optional(),
})

export async function POST(req: NextRequest) {
  const guard = await requireDevAccess(req, "webhooks:write")
  if (guard.error) return guard.error
  const ctx = guard.ctx!

  const body = await req.json().catch(() => ({}))
  const parsed = postSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  try {
    const result = await createApiKey(ctx.tenant.id, {
      name: parsed.data.name,
      scopes: (parsed.data.scopes as ApiScope[]) || undefined,
      rateLimitPerMin: parsed.data.rateLimitPerMin,
    })
    return json(result, 201)
  } catch (e: any) {
    return errorResponse(e?.message || "Failed to create API key", 400)
  }
}
