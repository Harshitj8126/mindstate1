import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import {
  createExpenseCategory,
  getExpenseCategories,
} from "@/lib/kirana-expenses"
import { z } from "zod"

// ─── GET /api/v1/kirana/expenses/categories ──────────────────────────────────
// List all expense categories for the tenant. On first call (when the tenant
// has zero categories), the 10 default Indian kirana categories are seeded
// automatically (Rent, Electricity, Salaries, Transport, Supplies, Maintenance,
// Marketing, Bank Charges, Taxes, Miscellaneous).
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  try {
    const categories = await getExpenseCategories(ctx.tenant.id)
    return json({ categories, total: categories.length })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch expense categories", 500)
  }
}

// ─── POST /api/v1/kirana/expenses/categories ─────────────────────────────────
// Create a custom expense category. Name must be unique per tenant (case-
// insensitive). Schema has @@unique([tenantId, name]) so duplicates also fail
// at the DB level — the lib does a JS-side case-insensitive pre-check first
// (SQLite doesn't support Prisma's `mode: "insensitive"` filter).
//
// Body: { name: string, description?: string }
const createSchema = z.object({
  name: z.string().min(1).max(80),
  description: z.string().max(500).optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const rawBody = await req.json().catch(() => ({}))
  const body: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(rawBody)) {
    if (v === null || v === "" || v === undefined) continue
    body[k] = v
  }
  const parsed = createSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  try {
    const category = await createExpenseCategory(
      ctx.tenant.id,
      parsed.data.name,
      parsed.data.description
    )
    await logEvent({
      tenantId: ctx.tenant.id,
      eventType: "session_started",
      properties: {
        action: "kirana_expense_category_created",
        categoryId: category.id,
        name: category.name,
      },
    }).catch(() => {})
    return json({ category }, 201)
  } catch (err: any) {
    const msg = err?.message || "Failed to create expense category"
    if (/already exists/i.test(msg)) return errorResponse(msg, 409)
    return errorResponse(msg, 400)
  }
}
