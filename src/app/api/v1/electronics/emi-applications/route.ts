import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"
import { createLoan as bajajCreate } from "@/lib/elec-erp/bajaj-emi-service"
import { createLoan as hdfcCreate } from "@/lib/elec-erp/hdfc-emi-service"
export const runtime = "nodejs"

const createSchema = z.object({
  partnerCode: z.enum(["BAJAJ", "HDFC"]),
  saleId: z.string().optional(),
  customerName: z.string().min(1, "customerName is required"),
  customerPhone: z.string().min(10, "customerPhone is required"),
  customerPan: z.string().optional(),
  amount: z.number().min(1, "amount must be > 0"),
  tenureMonths: z.number().int().min(1),
  productId: z.string().optional(),
})

// ─── POST /api/v1/electronics/emi-applications ──────────────────────────────
// 1. Look up the active partner by partnerCode (tenant-scoped).
// 2. Create an ElecEmiApplication with status='initiated'.
// 3. Dispatch to the partner service's createLoan, which updates the
//    application with partner response + commission figures.
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = createSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  const d = parsed.data

  const partner = await db.elecEmiPartner.findFirst({
    where: { tenantId: ctx.tenant.id, partnerCode: d.partnerCode, isActive: true },
    select: { id: true, partnerCode: true },
  })
  if (!partner) return errorResponse(`Partner ${d.partnerCode} not configured for tenant`, 404)

  try {
    // Create application with status='initiated' first.
    const application = await db.elecEmiApplication.create({
      data: {
        tenantId: ctx.tenant.id,
        partnerId: partner.id,
        saleId: d.saleId ?? null,
        customerPhone: d.customerPhone,
        customerName: d.customerName,
        customerPan: d.customerPan ?? null,
        amount: d.amount,
        tenureMonths: d.tenureMonths,
        isPreApproved: false,
        status: "initiated",
      },
    })

    // Dispatch to the partner service to create the loan.
    const loanResult =
      d.partnerCode === "BAJAJ"
        ? await bajajCreate(ctx.tenant.id, application.id, {
            amount: d.amount,
            tenureMonths: d.tenureMonths,
            customerPan: d.customerPan ?? null,
            productId: d.productId ?? null,
            saleId: d.saleId ?? null,
          })
        : await hdfcCreate(ctx.tenant.id, application.id, {
            amount: d.amount,
            tenureMonths: d.tenureMonths,
            customerPan: d.customerPan ?? null,
            productId: d.productId ?? null,
            saleId: d.saleId ?? null,
          })

    const updated = await db.elecEmiApplication.findUnique({ where: { id: application.id } })
    return json({ application: updated, loan: loanResult }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to create EMI application", 422)
  }
}

// ─── GET /api/v1/electronics/emi-applications ────────────────────────────────
// list (filter: partnerId, status, dateRange, page, pageSize)
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const sp = req.nextUrl.searchParams
  const page = parseInt(sp.get("page") || "1", 10) || 1
  const pageSize = parseInt(sp.get("pageSize") || "20", 10) || 20
  const partnerId = sp.get("partnerId") || undefined
  const status = sp.get("status") || undefined
  const fromDate = sp.get("fromDate")
  const toDate = sp.get("toDate")

  const where: any = { tenantId: ctx.tenant.id }
  if (partnerId) where.partnerId = partnerId
  if (status) where.status = status
  if (fromDate || toDate) {
    where.appliedAt = {}
    if (fromDate) where.appliedAt.gte = new Date(fromDate)
    if (toDate) where.appliedAt.lte = new Date(toDate)
  }

  try {
    const [applications, total] = await Promise.all([
      db.elecEmiApplication.findMany({
        where,
        orderBy: { appliedAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          partner: { select: { id: true, partnerCode: true, partnerName: true } },
          sale: { select: { id: true, invoiceNumber: true } },
        },
      }),
      db.elecEmiApplication.count({ where }),
    ])
    return json({ applications, total, page, pageSize })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to list EMI applications", 422)
  }
}
