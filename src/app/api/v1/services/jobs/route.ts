import { NextRequest, NextResponse } from "next/server"
import { getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"

// GET /api/v1/services/jobs — list all service jobs
// POST /api/v1/services/jobs — create a new service job

export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx || !ctx.tenantId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  try {
    const jobs = await db.serviceJob.findMany({
      where: { tenantId: ctx.tenantId },
      orderBy: { createdAt: "desc" },
      take: 100,
    })
    return NextResponse.json({ jobs })
  } catch (err: any) {
    return NextResponse.json({ error: String(err?.message || err).slice(0, 200) }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx || !ctx.tenantId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  try {
    const body = await req.json()
    const year = new Date().getFullYear()
    const count = await db.serviceJob.count({ where: { tenantId: ctx.tenantId } })
    const jobNumber = `JOB-${year}-${String(count + 1).padStart(4, "0")}`

    const job = await db.serviceJob.create({
      data: {
        tenantId: ctx.tenantId,
        jobNumber,
        customerName: body.customerName || "Walk-in",
        customerPhone: body.customerPhone || "",
        customerAddress: body.customerAddress || null,
        serviceType: body.serviceType || "other",
        serviceDescription: body.serviceDescription || null,
        scheduledDate: body.scheduledDate ? new Date(body.scheduledDate) : null,
        priority: body.priority || "normal",
        estimatedCost: body.estimatedCost || 0,
        status: "pending",
      },
    })
    return NextResponse.json({ ok: true, job })
  } catch (err: any) {
    return NextResponse.json({ error: String(err?.message || err).slice(0, 200) }, { status: 500 })
  }
}
