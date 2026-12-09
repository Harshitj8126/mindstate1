import { NextRequest } from "next/server"
import { errorResponse, json } from "@/lib/api-helpers"
import { requireDevAccess } from "@/lib/dev-access"
import { listTasks, createTask, type TaskPriority } from "@/lib/task-service"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/dev/tasks — list tasks.
export async function GET(req: NextRequest) {
  const guard = await requireDevAccess(req, "tasks:read")
  if (guard.error) return guard.error
  const ctx = guard.ctx!

  const sp = req.nextUrl.searchParams
  const result = await listTasks(ctx.tenant.id, {
    status: (sp.get("status") as any) || undefined,
    assignedTo: sp.get("assignedTo") || undefined,
    conversationId: sp.get("conversationId") || undefined,
    ticketId: sp.get("ticketId") || undefined,
    dueBefore: sp.get("dueBefore") || undefined,
    page: parseInt(sp.get("page") || "1", 10),
    pageSize: parseInt(sp.get("pageSize") || "50", 10),
  })
  return json(result)
}

// POST /api/v1/dev/tasks — create a task.
const postSchema = z.object({
  title: z.string().min(1).max(200),
  description: z.string().max(5000).optional(),
  assignedTo: z.string().optional(),
  dueDate: z.string().optional(),
  priority: z.enum(["low", "medium", "high"]).optional(),
  conversationId: z.string().optional(),
  ticketId: z.string().optional(),
})

export async function POST(req: NextRequest) {
  const guard = await requireDevAccess(req, "tasks:write")
  if (guard.error) return guard.error
  const ctx = guard.ctx!

  const body = await req.json().catch(() => ({}))
  const parsed = postSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  try {
    const task = await createTask(ctx.tenant.id, {
      title: parsed.data.title,
      description: parsed.data.description ?? null,
      assignedTo: parsed.data.assignedTo ?? null,
      assignedBy: ctx.user.id,
      dueDate: parsed.data.dueDate ?? null,
      priority: (parsed.data.priority as TaskPriority) || "medium",
      conversationId: parsed.data.conversationId ?? null,
      ticketId: parsed.data.ticketId ?? null,
      createdBy: ctx.user.id,
    })
    return json({ task }, 201)
  } catch (e: any) {
    return errorResponse(e?.message || "Failed to create task", 400)
  }
}
