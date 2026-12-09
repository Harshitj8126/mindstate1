import { NextRequest } from "next/server"
import { errorResponse, json } from "@/lib/api-helpers"
import { requireDevAccess } from "@/lib/dev-access"
import { listConnectors, createConnector, ALL_CONNECTOR_TYPES, type ConnectorType, type ConnectorConfig } from "@/lib/connector-service"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 10

// GET /api/v1/dev/connectors — list external connectors.
export async function GET(req: NextRequest) {
  const guard = await requireDevAccess(req, "webhooks:read")
  if (guard.error) return guard.error
  const ctx = guard.ctx!

  const sp = req.nextUrl.searchParams
  const isActiveParam = sp.get("isActive")
  const connectors = await listConnectors(ctx.tenant.id, {
    type: sp.get("type") || undefined,
    isActive: isActiveParam === "true" ? true : isActiveParam === "false" ? false : undefined,
  })
  return json({ connectors, total: connectors.length, availableTypes: ALL_CONNECTOR_TYPES })
}

// POST /api/v1/dev/connectors — create a new connector.
// Body: { type, name, config: { url, apiKey?, listName?, priority?, sheetName?, method?, headers? } }
const postSchema = z.object({
  type: z.enum(["crm", "helpdesk", "spreadsheet", "generic"]),
  name: z.string().min(1).max(120),
  config: z.object({
    url: z.string().url(),
    apiKey: z.string().optional(),
    listName: z.string().optional(),
    priority: z.string().optional(),
    sheetName: z.string().optional(),
    method: z.string().optional(),
    headers: z.record(z.string(), z.string()).optional(),
  }),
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
    const connector = await createConnector(ctx.tenant.id, {
      type: parsed.data.type as ConnectorType,
      name: parsed.data.name,
      config: parsed.data.config as ConnectorConfig,
    })
    return json({ connector }, 201)
  } catch (e: any) {
    return errorResponse(e?.message || "Failed to create connector", 400)
  }
}
