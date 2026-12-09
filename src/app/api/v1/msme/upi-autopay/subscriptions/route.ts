import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { createSubscription, getSubscriptions } from "@/lib/msme-erp/upi-autopay-service"
export const runtime = "nodejs"

const createSchema = z.object({
  customerContactId: z.string(),
  customerVpa: z.string(),
  amount: z.number().positive(),
  frequency: z.enum(["weekly", "monthly", "quarterly", "yearly"]),
  startDate: z.string().transform((s) => new Date(s)),
  endDate: z.string().transform((s) => new Date(s)).optional(),
  linkedInvoiceId: z.string().optional(),
})

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const url = new URL(req.url)
  const filter: { status?: string; customerContactId?: string } = {}
  const status = url.searchParams.get("status"); if (status) filter.status = status
  const customerContactId = url.searchParams.get("customerContactId"); if (customerContactId) filter.customerContactId = customerContactId
  try {
    const subscriptions = await getSubscriptions(ctx.tenant.id, filter)
    return json({ subscriptions })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to list subscriptions", 422)
  }
}

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = createSchema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const subscription = await createSubscription(ctx.tenant.id, parsed.data as any)
    return json({ subscription }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to create subscription", 422)
  }
}
