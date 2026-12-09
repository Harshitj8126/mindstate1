import { NextRequest } from "next/server"
import { z } from "zod"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { db } from "@/lib/db"

export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  try {
    const [projects, tasks, slaPolicies, openTickets] = await Promise.all([
      db.orgProject.findMany({
        where: { tenantId: ctx.tenant.id },
        include: { milestones: { orderBy: { createdAt: "asc" } } },
        orderBy: { createdAt: "desc" },
        take: 50,
      }),
      db.task.findMany({
        where: { tenantId: ctx.tenant.id },
        orderBy: { createdAt: "desc" },
        take: 50,
      }),
      db.supportSlaPolicy.findMany({
        where: { tenantId: ctx.tenant.id },
      }),
      db.ticket.findMany({
        where: { tenantId: ctx.tenant.id, status: { in: ["open", "in_progress"] } },
        select: { id: true, ticketNumber: true, title: true, priority: true, status: true, createdAt: true },
        take: 100,
      }),
    ])

    const policyMap = new Map(slaPolicies.map((p) => [p.priority, p]))
    const now = Date.now()
    const breachedTickets = openTickets.filter((t) => {
      const policy = policyMap.get(t.priority)
      const maxMins = policy?.resolutionMinutes ?? 480
      const ageMins = (now - new Date(t.createdAt).getTime()) / 60000
      return ageMins > maxMins
    })

    return json({ projects, tasks, slaPolicies, openTicketsCount: openTickets.length, breachedTickets })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to load projects and SLA", 500)
  }
}

const postSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("project"),
    title: z.string().min(1),
    department: z.string().optional(),
    ownerName: z.string().optional(),
    budgetInr: z.number().nonnegative().optional(),
    dueDate: z.string().optional(),
    description: z.string().optional(),
  }),
  z.object({
    kind: z.literal("milestone"),
    projectId: z.string().min(1),
    title: z.string().min(1),
    ownerName: z.string().optional(),
    dueDate: z.string().optional(),
  }),
  z.object({
    kind: z.literal("sla"),
    priority: z.enum(["low", "medium", "high", "urgent"]),
    firstResponseMinutes: z.number().int().positive(),
    resolutionMinutes: z.number().int().positive(),
    escalateToRole: z.string().optional(),
  }),
])

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const body = await req.json().catch(() => ({}))
  const parsed = postSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  try {
    if (parsed.data.kind === "project") {
      const project = await db.orgProject.create({
        data: {
          tenantId: ctx.tenant.id,
          title: parsed.data.title,
          department: parsed.data.department || "operations",
          ownerName: parsed.data.ownerName || ctx.user.name || null,
          budgetInr: parsed.data.budgetInr ?? 0,
          dueDate: parsed.data.dueDate ? new Date(parsed.data.dueDate) : null,
          description: parsed.data.description || null,
        },
      })
      return json({ project }, 201)
    }

    if (parsed.data.kind === "milestone") {
      const proj = await db.orgProject.findFirst({
        where: { id: parsed.data.projectId, tenantId: ctx.tenant.id },
      })
      if (!proj) return errorResponse("Project not found", 404)
      const milestone = await db.orgProjectMilestone.create({
        data: {
          tenantId: ctx.tenant.id,
          projectId: proj.id,
          title: parsed.data.title,
          ownerName: parsed.data.ownerName || null,
          dueDate: parsed.data.dueDate ? new Date(parsed.data.dueDate) : null,
        },
      })
      return json({ milestone }, 201)
    }

    const policy = await db.supportSlaPolicy.upsert({
      where: { tenantId_priority: { tenantId: ctx.tenant.id, priority: parsed.data.priority } },
      create: {
        tenantId: ctx.tenant.id,
        priority: parsed.data.priority,
        firstResponseMinutes: parsed.data.firstResponseMinutes,
        resolutionMinutes: parsed.data.resolutionMinutes,
        escalateToRole: parsed.data.escalateToRole || "owner",
      },
      update: {
        firstResponseMinutes: parsed.data.firstResponseMinutes,
        resolutionMinutes: parsed.data.resolutionMinutes,
        escalateToRole: parsed.data.escalateToRole || "owner",
      },
    })
    return json({ slaPolicy: policy }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to save project/SLA record", 500)
  }
}

export async function PATCH(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const body = await req.json().catch(() => ({}))
  const { kind, id, status } = body || {}
  if (!id || !status) return errorResponse("id and status are required", 422)
  try {
    if (kind === "milestone") {
      const existing = await db.orgProjectMilestone.findFirst({ where: { id, tenantId: ctx.tenant.id } })
      if (!existing) return errorResponse("Milestone not found", 404)
      const updated = await db.orgProjectMilestone.update({
        where: { id },
        data: { status, ...(status === "completed" ? { completedAt: new Date() } : {}) },
      })
      return json({ milestone: updated })
    }
    const existing = await db.orgProject.findFirst({ where: { id, tenantId: ctx.tenant.id } })
    if (!existing) return errorResponse("Project not found", 404)
    const updated = await db.orgProject.update({ where: { id }, data: { status } })
    return json({ project: updated })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to update project record", 500)
  }
}
