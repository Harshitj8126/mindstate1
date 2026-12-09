import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { getFinancialPeriods, createFinancialPeriod } from "@/lib/kirana-accounting"
import { z } from "zod"

// ─── GET /api/v1/kirana/accounting/periods ───────────────────────────────────
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  try {
    const periods = await getFinancialPeriods(ctx.tenant.id)
    return json({ periods, count: periods.length })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch financial periods", 500)
  }
}

// ─── POST /api/v1/kirana/accounting/periods ──────────────────────────────────
// Body: { name, startDate, endDate, notes? }
const createSchema = z.object({
  name: z.string().min(1).max(120),
  startDate: z.string().datetime(),
  endDate: z.string().datetime(),
  notes: z.string().max(1000).optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const rawBody = await req.json().catch(() => ({}))
  const body: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(rawBody)) {
    if (v === undefined || v === "") continue
    body[k] = v
  }
  const parsed = createSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  const startDate = new Date(parsed.data.startDate)
  const endDate = new Date(parsed.data.endDate)

  try {
    const period = await createFinancialPeriod(ctx.tenant.id, {
      name: parsed.data.name,
      startDate,
      endDate,
      notes: parsed.data.notes,
    })

    await logEvent({
      tenantId: ctx.tenant.id,
      eventType: "session_started",
      properties: {
        action: "kirana_accounting_period_created",
        periodId: period.id,
        name: period.name,
      },
    }).catch(() => {})

    return json({ period }, 201)
  } catch (err: any) {
    const msg = err?.message || "Failed to create financial period"
    if (/already exists|required|must be/i.test(msg)) {
      return errorResponse(msg, 400)
    }
    return errorResponse(msg, 500)
  }
}
