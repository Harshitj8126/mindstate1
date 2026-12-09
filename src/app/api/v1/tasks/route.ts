import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { listTasks, createTask, type TaskPriority } from "@/lib/task-service"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/tasks — list tasks with filters.
//
// Query params (all optional):
//   - status: open | in_progress | completed | cancelled
//   - assignedTo: userId
//   - dueBefore: ISO date string (tasks with dueDate <= this date)
//   - conversationId, ticketId
//   - page, pageSize (default 1, 50; max 200)
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const sp = req.nextUrl.searchParams
  const result = await listTasks(ctx.tenant.id, {
    status: (sp.get("status") as any) || undefined,
    assignedTo: sp.get("assignedTo") || undefined,
    dueBefore: sp.get("dueBefore") || undefined,
    conversationId: sp.get("conversationId") || undefined,
    ticketId: sp.get("ticketId") || undefined,
    page: parseInt(sp.get("page") || "1", 10),
    pageSize: parseInt(sp.get("pageSize") || "50", 10),
  })
  return json(result)
}

const createSchema = z.object({
  title: z.string().min(1).max(500),
  description: z.string().max(8000).optional().nullable(),
  assignedTo: z.string().optional().nullable(),
  dueDate: z.string().optional().nullable(),
  priority: z.enum(["low", "medium", "high"]).optional(),
  conversationId: z.string().optional().nullable(),
  ticketId: z.string().optional().nullable(),
})

// POST /api/v1/tasks — create a task.
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const body = await req.json().catch(() => ({}))
  const parsed = createSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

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
