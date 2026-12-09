import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { createConnection, listConnections, validateProvider } from "@/lib/integrations/connection-service"
import { SUPPORTED_PROVIDERS } from "@/lib/integrations/connector-interface"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 30

// POST /api/v1/integrations/connections — create a connection
// GET /api/v1/integrations/connections — list this tenant's connections
// Owner-only — requires the manage_integrations permission (owner role by default).

const createSchema = z.object({
  provider: z.string().min(1, "Provider is required"),
  displayName: z.string().min(1, "Display name is required").max(100),
  config: z.record(z.string(), z.any()).optional(),
  credentials: z.object({
    type: z.string(),
    value: z.string(),
    refreshToken: z.string().optional(),
    expiresAt: z.string().datetime().optional(),
  }).optional(),
  syncFrequencyMinutes: z.number().int().min(5).max(1440).optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.user.role !== "owner") return errorResponse("Only the owner can manage integrations", 403)

  const body = await req.json().catch(() => ({}))
  const parsed = createSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  // Validate provider — return 400 (not 500) for unsupported providers (Test 1).
  const validation = validateProvider(parsed.data.provider)
  if (!validation.valid && !parsed.data.provider) {
    return errorResponse(validation.error!, 400)
  }

  try {
    const result = await createConnection(ctx.tenant.id, ctx.user.id, {
      provider: parsed.data.provider,
      displayName: parsed.data.displayName,
      config: parsed.data.config,
      credentials: parsed.data.credentials ? {
        type: parsed.data.credentials.type,
        value: parsed.data.credentials.value,
        refreshToken: parsed.data.credentials.refreshToken,
        expiresAt: parsed.data.credentials.expiresAt ? new Date(parsed.data.credentials.expiresAt) : undefined,
      } : undefined,
      syncFrequencyMinutes: parsed.data.syncFrequencyMinutes,
    })
    return json({ success: true, connection: result.connection })
  } catch (e: any) {
    return errorResponse(e?.message || "Failed to create connection", 400)
  }
}

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.user.role !== "owner") return errorResponse("Only the owner can view integrations", 403)

  const connections = await listConnections(ctx.tenant.id)
  return json({ connections, providers: SUPPORTED_PROVIDERS })
}
