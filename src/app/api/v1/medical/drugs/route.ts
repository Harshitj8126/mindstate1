import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { isVerticalMatch } from "@/lib/plans"
import { z } from "zod"

// ─── GET /api/v1/medical/drugs ───────────────────────────────────────────────
// List drugs with filters: category, schedule, search, lowStock
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  if (!isVerticalMatch(ctx.tenant.businessType, "medical_store")) {
    return errorResponse("Pharmacy module is only available for medical store businesses", 403)
  }

  const category = req.nextUrl.searchParams.get("category")
  const schedule = req.nextUrl.searchParams.get("schedule")
  const search = req.nextUrl.searchParams.get("search")
  const lowStock = req.nextUrl.searchParams.get("lowStock")

  const where: any = { tenantId: ctx.tenant.id }
  if (category) where.category = category
  if (schedule) where.schedule = schedule
  if (lowStock === "true") {
    // stockQuantity at or below reorderLevel = reorder needed
    where.stockQuantity = { lte: db.medDrug.fields.reorderLevel }
  }
  if (search) {
    where.OR = [
      { name: { contains: search } },
      { genericName: { contains: search } },
      { manufacturer: { contains: search } },
      { category: { contains: search } },
    ]
  }

  const [drugs, total, byCategory, bySchedule, lowStockCount] = await Promise.all([
    db.medDrug.findMany({
      where,
      orderBy: [{ category: "asc" }, { name: "asc" }],
    }),
    db.medDrug.count({ where }),
    db.medDrug.groupBy({
      by: ["category"],
      where: { tenantId: ctx.tenant.id },
      _count: true,
    }),
    db.medDrug.groupBy({
      by: ["schedule"],
      where: { tenantId: ctx.tenant.id },
      _count: true,
    }),
    db.medDrug.count({
      where: {
        tenantId: ctx.tenant.id,
        stockQuantity: { lte: db.medDrug.fields.reorderLevel },
      },
    }),
  ])

  return json({
    drugs,
    total,
    categoryCounts: byCategory.reduce((acc, c) => ({ ...acc, [c.category]: c._count }), {}),
    scheduleCounts: bySchedule.reduce((acc, s) => ({ ...acc, [s.schedule]: s._count }), {}),
    lowStockCount,
  })
}

// ─── POST /api/v1/medical/drugs ──────────────────────────────────────────────
const drugSchema = z.object({
  name: z.string().min(1, "Drug name is required"),
  genericName: z.string().optional(),
  manufacturer: z.string().optional(),
  category: z.string().optional(),
  form: z.enum(["tablet", "capsule", "syrup", "injection", "cream", "drops", "powder"]).optional(),
  strength: z.string().optional(),
  packSize: z.string().optional(),
  price: z.number().min(0, "Price must be >= 0"),
  stockQuantity: z.number().int().min(0).optional(),
  reorderLevel: z.number().int().min(0).optional(),
  schedule: z.enum(["OTC", "H", "H1", "X"]).optional(),
  requiresPrescription: z.boolean().optional(),
  isAvailable: z.boolean().optional(),
  expiryDate: z.string().optional(),
  batchNumber: z.string().optional(),
  storageCondition: z.string().optional(),
  sideEffects: z.string().optional(),
  contraindications: z.string().optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  if (!isVerticalMatch(ctx.tenant.businessType, "medical_store")) {
    return errorResponse("Pharmacy module is only available for medical store businesses", 403)
  }

  const body = await req.json().catch(() => ({}))
  const parsed = drugSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  // Schedule H/H1/X automatically require a prescription
  const sched = parsed.data.schedule || "OTC"
  const requiresRx = parsed.data.requiresPrescription ?? (sched === "H" || sched === "H1" || sched === "X")

  // Convert expiryDate string -> Date if provided
  const { expiryDate, ...rest } = parsed.data
  const data: any = { ...rest, requiresPrescription: requiresRx }
  if (expiryDate) {
    const dt = new Date(expiryDate)
    if (!isNaN(dt.getTime())) data.expiryDate = dt
  }

  const drug = await db.medDrug.create({
    data: { ...data, tenantId: ctx.tenant.id },
  })

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "med_drug_created",
    properties: { drugId: drug.id, name: drug.name, schedule: drug.schedule },
  })

  return json({ drug }, 201)
}
