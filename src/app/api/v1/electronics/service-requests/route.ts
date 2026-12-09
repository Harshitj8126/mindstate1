import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { z } from "zod"

// ─── GET /api/v1/electronics/service-requests ────────────────────────────────
// List service requests with filters: status, priority, search, warrantyClaim
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  if (ctx.tenant.businessType !== "electronics") {
    return errorResponse("Electronics module is only available for electronics businesses", 403)
  }

  const status = req.nextUrl.searchParams.get("status")
  const priority = req.nextUrl.searchParams.get("priority")
  const search = req.nextUrl.searchParams.get("search")
  const warrantyClaim = req.nextUrl.searchParams.get("warrantyClaim")

  const where: any = { tenantId: ctx.tenant.id }
  if (status) where.status = status
  if (priority) where.priority = priority
  if (warrantyClaim === "true") where.warrantyClaim = true
  if (search) {
    where.OR = [
      { customerName: { contains: search } },
      { customerPhone: { contains: search } },
      { productBrand: { contains: search } },
      { productModel: { contains: search } },
      { serialNumber: { contains: search } },
      { issueDescription: { contains: search } },
      { assignedTech: { contains: search } },
    ]
  }

  const [requests, total, byStatus, byPriority, warrantyClaimCount] = await Promise.all([
    db.elecServiceRequest.findMany({
      where,
      orderBy: [{ priority: "desc" }, { createdAt: "desc" }],
      take: 100,
      include: {
        sale: {
          select: {
            id: true, invoiceNumber: true, productName: true,
            warrantyEndDate: true, serialNumber: true,
          },
        },
      },
    }),
    db.elecServiceRequest.count({ where }),
    db.elecServiceRequest.groupBy({
      by: ["status"],
      where: { tenantId: ctx.tenant.id },
      _count: true,
    }),
    db.elecServiceRequest.groupBy({
      by: ["priority"],
      where: { tenantId: ctx.tenant.id },
      _count: true,
    }),
    db.elecServiceRequest.count({
      where: { tenantId: ctx.tenant.id, warrantyClaim: true },
    }),
  ])

  return json({
    requests,
    total,
    statusCounts: byStatus.reduce((acc, s) => ({ ...acc, [s.status]: s._count }), {}),
    priorityCounts: byPriority.reduce((acc, p) => ({ ...acc, [p.priority]: p._count }), {}),
    warrantyClaimCount,
  })
}

// ─── POST /api/v1/electronics/service-requests ───────────────────────────────
const serviceRequestSchema = z.object({
  saleId: z.string().optional().nullable(),
  customerName: z.string().min(1, "Customer name is required"),
  customerPhone: z.string().min(1, "Customer phone is required"),
  productBrand: z.string().min(1, "Product brand is required"),
  productModel: z.string().min(1, "Product model is required"),
  serialNumber: z.string().optional(),
  issueDescription: z.string().min(1, "Issue description is required"),
  serviceType: z.enum(["repair", "installation", "warranty_claim", "amc_service", "general"]).optional(),
  status: z.enum(["pending", "diagnosed", "in_progress", "completed", "rejected", "escalated"]).optional(),
  priority: z.enum(["low", "normal", "high", "urgent"]).optional(),
  assignedTech: z.string().optional(),
  estimatedCost: z.number().min(0).optional(),
  actualCost: z.number().min(0).optional(),
  warrantyClaim: z.boolean().optional(),
  scheduledDate: z.string().optional(),
  notes: z.string().optional(),
  conversationId: z.string().optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  if (ctx.tenant.businessType !== "electronics") {
    return errorResponse("Electronics module is only available for electronics businesses", 403)
  }

  const body = await req.json().catch(() => ({}))
  const parsed = serviceRequestSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  // If saleId provided, verify ownership and auto-fill serial number / warranty flag
  let saleIdToLink: string | null = parsed.data.saleId || null
  let serialNumber = parsed.data.serialNumber
  let warrantyClaim = parsed.data.warrantyClaim || false
  if (saleIdToLink) {
    const sale = await db.elecSale.findFirst({
      where: { id: saleIdToLink, tenantId: ctx.tenant.id },
      select: { id: true, serialNumber: true, warrantyEndDate: true, customerName: true, customerPhone: true, productName: true },
    })
    if (!sale) {
      return errorResponse("Linked sale not found in your records", 404)
    }
    if (!serialNumber && sale.serialNumber) serialNumber = sale.serialNumber
    // Auto-flag warranty claim if warranty is still active
    if (sale.warrantyEndDate && sale.warrantyEndDate >= new Date()) {
      warrantyClaim = true
    }
  }

  // Scheduled date conversion
  const { scheduledDate, saleId, ...rest } = parsed.data
  const data: any = {
    ...rest,
    serialNumber,
    warrantyClaim,
    saleId: saleIdToLink,
    tenantId: ctx.tenant.id,
  }
  if (scheduledDate) {
    const dt = new Date(scheduledDate)
    if (!isNaN(dt.getTime())) data.scheduledDate = dt
  }

  const serviceRequest = await db.elecServiceRequest.create({ data })

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "elec_service_request_created",
    properties: {
      requestId: serviceRequest.id,
      customerName: serviceRequest.customerName,
      productBrand: serviceRequest.productBrand,
      serviceType: serviceRequest.serviceType,
      warrantyClaim: serviceRequest.warrantyClaim,
    },
  })

  return json({ serviceRequest }, 201)
}
