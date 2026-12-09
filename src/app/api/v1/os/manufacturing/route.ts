import { NextRequest } from "next/server"
import { z } from "zod"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { db } from "@/lib/db"

export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  try {
    const [boms, workOrders, machines, maintenanceLogs, qualityChecks] = await Promise.all([
      db.msmeBom.findMany({ where: { tenantId: ctx.tenant.id }, take: 50, orderBy: { createdAt: "desc" } }),
      db.msmeWorkOrder.findMany({ where: { tenantId: ctx.tenant.id }, take: 50, orderBy: { createdAt: "desc" } }),
      db.manufacturingMachine.findMany({ where: { tenantId: ctx.tenant.id }, orderBy: { createdAt: "desc" } }),
      db.machineMaintenanceLog.findMany({
        where: { tenantId: ctx.tenant.id },
        include: { machine: { select: { id: true, name: true } } },
        orderBy: { scheduledAt: "asc" },
        take: 50,
      }),
      db.workOrderQualityCheck.findMany({
        where: { tenantId: ctx.tenant.id },
        orderBy: { checkedAt: "desc" },
        take: 50,
      }),
    ])
    return json({ boms, workOrders, machines, maintenanceLogs, qualityChecks })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to load manufacturing data", 500)
  }
}

const postSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("machine"),
    name: z.string().min(1),
    code: z.string().optional(),
    category: z.string().optional(),
    location: z.string().optional(),
    hourlyCostInr: z.number().nonnegative().optional(),
    nextMaintenanceAt: z.string().optional(),
  }),
  z.object({
    kind: z.literal("maintenance"),
    machineId: z.string().min(1),
    type: z.enum(["preventive", "breakdown", "calibration"]).optional(),
    scheduledAt: z.string().min(1),
    technician: z.string().optional(),
    costInr: z.number().nonnegative().optional(),
    notes: z.string().optional(),
  }),
  z.object({
    kind: z.literal("qc"),
    workOrderId: z.string().min(1),
    workOrderNumber: z.string().optional(),
    stage: z.enum(["incoming", "in_process", "final"]).optional(),
    inspectedQty: z.number().positive(),
    passedQty: z.number().nonnegative(),
    rejectedQty: z.number().nonnegative(),
    result: z.enum(["passed", "conditional", "failed"]),
    inspectorName: z.string().optional(),
    notes: z.string().optional(),
  }),
])

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const body = await req.json().catch(() => ({}))
  const parsed = postSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  try {
    if (parsed.data.kind === "machine") {
      const machine = await db.manufacturingMachine.create({
        data: {
          tenantId: ctx.tenant.id,
          name: parsed.data.name,
          code: parsed.data.code || null,
          category: parsed.data.category || null,
          location: parsed.data.location || null,
          hourlyCostInr: parsed.data.hourlyCostInr ?? 0,
          nextMaintenanceAt: parsed.data.nextMaintenanceAt ? new Date(parsed.data.nextMaintenanceAt) : null,
        },
      })
      return json({ machine }, 201)
    }

    if (parsed.data.kind === "maintenance") {
      const machine = await db.manufacturingMachine.findFirst({
        where: { id: parsed.data.machineId, tenantId: ctx.tenant.id },
      })
      if (!machine) return errorResponse("Machine not found", 404)
      const log = await db.machineMaintenanceLog.create({
        data: {
          tenantId: ctx.tenant.id,
          machineId: machine.id,
          type: parsed.data.type || "preventive",
          scheduledAt: new Date(parsed.data.scheduledAt),
          technician: parsed.data.technician || null,
          costInr: parsed.data.costInr ?? 0,
          notes: parsed.data.notes || null,
        },
      })
      return json({ maintenanceLog: log }, 201)
    }

    const qc = await db.workOrderQualityCheck.create({
      data: {
        tenantId: ctx.tenant.id,
        workOrderId: parsed.data.workOrderId,
        workOrderNumber: parsed.data.workOrderNumber || null,
        stage: parsed.data.stage || "final",
        inspectedQty: parsed.data.inspectedQty,
        passedQty: parsed.data.passedQty,
        rejectedQty: parsed.data.rejectedQty,
        result: parsed.data.result,
        inspectorName: parsed.data.inspectorName || ctx.user.name || "QA Inspector",
        notes: parsed.data.notes || null,
      },
    })
    return json({ qualityCheck: qc }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to save manufacturing record", 500)
  }
}

export async function PATCH(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const body = await req.json().catch(() => ({}))
  const { kind, id, status } = body || {}
  if (!id || !status) return errorResponse("id and status are required", 422)
  try {
    if (kind === "maintenance") {
      const existing = await db.machineMaintenanceLog.findFirst({ where: { id, tenantId: ctx.tenant.id } })
      if (!existing) return errorResponse("Maintenance log not found", 404)
      const updated = await db.machineMaintenanceLog.update({
        where: { id },
        data: {
          status,
          ...(status === "completed" ? { completedAt: new Date() } : {}),
        },
      })
      if (status === "completed") {
        await db.manufacturingMachine.update({
          where: { id: existing.machineId },
          data: { status: "operational", lastMaintenanceAt: new Date() },
        })
      }
      return json({ maintenanceLog: updated })
    }
    if (kind === "machine") {
      const existing = await db.manufacturingMachine.findFirst({ where: { id, tenantId: ctx.tenant.id } })
      if (!existing) return errorResponse("Machine not found", 404)
      const updated = await db.manufacturingMachine.update({ where: { id }, data: { status } })
      return json({ machine: updated })
    }
    return errorResponse("Unsupported kind", 422)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to update manufacturing record", 500)
  }
}
