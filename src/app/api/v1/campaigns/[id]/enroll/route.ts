import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { enrollCustomer, listEnrollments } from "@/lib/campaign-engine"
import { z } from "zod"

// ─── GET /api/v1/campaigns/[id]/enroll?status=active ─────────────────────────
// Lists enrollments in a campaign, optionally filtered by status.
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  const status = req.nextUrl.searchParams.get("status") || undefined
  const limit = Math.min(500, Math.max(1, Number(req.nextUrl.searchParams.get("limit") || 200)))

  const enrollments = await listEnrollments(ctx.tenant.id, id, status, limit)
  return json({ enrollments, total: enrollments.length })
}

// ─── POST /api/v1/campaigns/[id]/enroll ─────────────────────────────────────
// Enroll a single customer in the campaign.
// Body:
//   { customerId, customerPhone, customerName }
// OR
//   { customerPhone, customerName } — for non-Customer rows (manual phone)
// OR
//   { bulk: [{ customerPhone, customerName?, customerId? }, ...] } — batch enroll
const singleEnrollSchema = z.object({
  customerId: z.string().optional(),
  customerPhone: z.string().min(1),
  customerName: z.string().optional(),
})

const bulkEnrollSchema = z.object({
  bulk: z.array(singleEnrollSchema).min(1).max(500),
})

const postSchema = z.union([singleEnrollSchema, bulkEnrollSchema])

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  const body = await req.json().catch(() => ({}))
  const parsed = postSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  try {
    // Bulk path
    if ("bulk" in parsed.data) {
      const results: Array<{ phone: string; status: "enrolled" | "failed"; error?: string }> = []
      for (const item of parsed.data.bulk) {
        try {
          await enrollCustomer(ctx.tenant.id, {
            campaignSequenceId: id,
            customerId: item.customerId,
            customerPhone: item.customerPhone,
            customerName: item.customerName,
          })
          results.push({ phone: item.customerPhone, status: "enrolled" })
        } catch (e: any) {
          results.push({ phone: item.customerPhone, status: "failed", error: e?.message || String(e) })
        }
      }
      const enrolled = results.filter((r) => r.status === "enrolled").length
      const failed = results.filter((r) => r.status === "failed").length
      return json({ enrolled, failed, results })
    }

    // Single path
    const result = await enrollCustomer(ctx.tenant.id, {
      campaignSequenceId: id,
      customerId: parsed.data.customerId,
      customerPhone: parsed.data.customerPhone,
      customerName: parsed.data.customerName,
    })
    return json({ enrollment: result.enrollment }, 201)
  } catch (e: any) {
    return errorResponse(e?.message || "Failed to enroll customer", 500)
  }
}
