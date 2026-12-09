import { NextRequest } from "next/server"
import { z } from "zod"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { db } from "@/lib/db"

export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const today = new Date().toISOString().slice(0, 10)
  try {
    const [employees, attendances, leaveRequests, appraisals] = await Promise.all([
      db.employeeRecord.findMany({
        where: { tenantId: ctx.tenant.id },
        orderBy: { createdAt: "desc" },
      }),
      db.employeeAttendance.findMany({
        where: { tenantId: ctx.tenant.id, date: today },
        include: { employee: { select: { id: true, name: true, department: true } } },
      }),
      db.employeeLeaveRequest.findMany({
        where: { tenantId: ctx.tenant.id },
        include: { employee: { select: { id: true, name: true, department: true } } },
        orderBy: { createdAt: "desc" },
        take: 50,
      }),
      db.employeeAppraisal.findMany({
        where: { tenantId: ctx.tenant.id },
        include: { employee: { select: { id: true, name: true } } },
        orderBy: { createdAt: "desc" },
        take: 30,
      }),
    ])
    const monthlyPayrollInr = employees
      .filter((e) => e.status === "active")
      .reduce((s, e) => s + e.monthlySalary, 0)
    return json({ employees, attendancesToday: attendances, leaveRequests, appraisals, monthlyPayrollInr })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to load HR data", 500)
  }
}

const postSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("employee"),
    name: z.string().min(1),
    email: z.string().optional(),
    phone: z.string().optional(),
    department: z.string().optional(),
    designation: z.string().optional(),
    shiftName: z.string().optional(),
    monthlySalary: z.number().nonnegative().optional(),
    status: z.enum(["active", "onboarding", "on_leave", "inactive"]).optional(),
  }),
  z.object({
    kind: z.literal("attendance"),
    employeeId: z.string().min(1),
    date: z.string().optional(),
    status: z.enum(["present", "absent", "half_day", "late", "leave"]),
    notes: z.string().optional(),
  }),
  z.object({
    kind: z.literal("leave"),
    employeeId: z.string().min(1),
    leaveType: z.enum(["casual", "sick", "earned", "unpaid"]).optional(),
    fromDate: z.string().min(1),
    toDate: z.string().min(1),
    days: z.number().positive().optional(),
    reason: z.string().optional(),
  }),
  z.object({
    kind: z.literal("appraisal"),
    employeeId: z.string().min(1),
    period: z.string().min(1),
    rating: z.number().min(1).max(5),
    goalsSummary: z.string().optional(),
    feedback: z.string().optional(),
  }),
])

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const body = await req.json().catch(() => ({}))
  const parsed = postSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  try {
    if (parsed.data.kind === "employee") {
      const employee = await db.employeeRecord.create({
        data: {
          tenantId: ctx.tenant.id,
          name: parsed.data.name,
          email: parsed.data.email || null,
          phone: parsed.data.phone || null,
          department: parsed.data.department || "operations",
          designation: parsed.data.designation || null,
          shiftName: parsed.data.shiftName || null,
          monthlySalary: parsed.data.monthlySalary ?? 0,
          status: parsed.data.status || "active",
        },
      })
      return json({ employee }, 201)
    }

    const emp = await db.employeeRecord.findFirst({
      where: { id: parsed.data.employeeId, tenantId: ctx.tenant.id },
    })
    if (!emp) return errorResponse("Employee not found", 404)

    if (parsed.data.kind === "attendance") {
      const date = parsed.data.date || new Date().toISOString().slice(0, 10)
      const attendance = await db.employeeAttendance.upsert({
        where: { tenantId_employeeId_date: { tenantId: ctx.tenant.id, employeeId: emp.id, date } },
        create: {
          tenantId: ctx.tenant.id,
          employeeId: emp.id,
          date,
          status: parsed.data.status,
          checkInAt: parsed.data.status === "present" ? new Date() : null,
          notes: parsed.data.notes || null,
        },
        update: {
          status: parsed.data.status,
          notes: parsed.data.notes || null,
        },
      })
      return json({ attendance }, 201)
    }

    if (parsed.data.kind === "leave") {
      const leave = await db.employeeLeaveRequest.create({
        data: {
          tenantId: ctx.tenant.id,
          employeeId: emp.id,
          leaveType: parsed.data.leaveType || "casual",
          fromDate: parsed.data.fromDate,
          toDate: parsed.data.toDate,
          days: parsed.data.days ?? 1,
          reason: parsed.data.reason || null,
        },
      })
      return json({ leaveRequest: leave }, 201)
    }

    const appraisal = await db.employeeAppraisal.create({
      data: {
        tenantId: ctx.tenant.id,
        employeeId: emp.id,
        period: parsed.data.period,
        rating: parsed.data.rating,
        goalsSummary: parsed.data.goalsSummary || null,
        feedback: parsed.data.feedback || null,
        reviewerName: ctx.user.name || ctx.user.email,
      },
    })
    return json({ appraisal }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to save HR record", 500)
  }
}

export async function PATCH(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const body = await req.json().catch(() => ({}))
  const { leaveId, status } = body || {}
  if (!leaveId || !["approved", "rejected"].includes(status)) {
    return errorResponse("leaveId and status ('approved'|'rejected') are required", 422)
  }
  try {
    const leave = await db.employeeLeaveRequest.findFirst({
      where: { id: leaveId, tenantId: ctx.tenant.id },
    })
    if (!leave) return errorResponse("Leave request not found", 404)
    const updated = await db.employeeLeaveRequest.update({
      where: { id: leaveId },
      data: { status, reviewedBy: ctx.user.id, reviewedAt: new Date() },
    })
    return json({ leaveRequest: updated })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to update leave request", 500)
  }
}
