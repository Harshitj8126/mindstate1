import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { approveCommission, payCommission } from "@/lib/real-estate-crm"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/crm/brokers/[id] — broker detail + commissions
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "real_estate") return errorResponse("CRM is only available for Real Estate businesses", 403)
  const { id } = await params

  const broker = await db.crmBroker.findFirst({
    where: { id, tenantId: ctx.tenant.id },
    include: {
      commissionAccruals: {
        include: { _count: true },
        orderBy: { createdAt: "desc" },
        take: 20,
      },
    },
  })
  if (!broker) return errorResponse("Broker not found", 404)

  // Summary stats
  const accruals = broker.commissionAccruals
  const totalAccrued = accruals.reduce((s, a) => s + a.commissionAmount, 0)
  const totalPaid = accruals.filter(a => a.status === "paid").reduce((s, a) => s + a.netPayable, 0)
  const totalPending = accruals.filter(a => a.status === "accrued").reduce((s, a) => s + a.netPayable, 0)

  return json({
    broker,
    summary: { totalAccrued, totalPaid, totalPending, totalDeals: accruals.length },
  })
}

// POST /api/v1/crm/brokers/[id]?action=approve|pay
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "real_estate") return errorResponse("CRM is only available for Real Estate businesses", 403)
  const { id } = await params

  const action = req.nextUrl.searchParams.get("action") || "approve"
  const body = await req.json().catch(() => ({}))

  if (action === "approve") {
    const result = await approveCommission(ctx.tenant.id, body.accrualId, ctx.user.id)
    if (!result.success) return errorResponse(result.error, 400)
    return json({ commission: result.data })
  }

  if (action === "pay") {
    const result = await payCommission(ctx.tenant.id, body.accrualId, body.payoutReference || "bank-transfer")
    if (!result.success) return errorResponse(result.error, 400)
    return json({ commission: result.data })
  }

  return errorResponse("Unknown action. Use ?action=approve|pay", 400)
}
