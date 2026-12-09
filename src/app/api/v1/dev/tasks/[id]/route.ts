import { NextRequest } from "next/server"
import { errorResponse, json } from "@/lib/api-helpers"
import { requireDevAccess } from "@/lib/dev-access"
import { getTask, updateTask, completeTask, type TaskStatus, type TaskPriority } from "@/lib/task-service"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/dev/tasks/[id] — task detail.
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await requireDevAccess(req, "tasks:read")
  if (guard.error) return guard.error
  const ctx = guard.ctx!

  const { id } = await params
  const task = await getTask(ctx.tenant.id, id)
  if (!task) return errorResponse("Task not found", 404)
  return json({ task })
}

// PATCH /api/v1/dev/tasks/[id] — update a task.
const patchSchema = z.object({
  title: z.string().max(200).optional(),
  description: z.string().max(5000).nullable().optional(),
  status: z.enum(["open", "in_progress", "completed", "cancelled"]).optional(),
  assignedTo: z.union([z.string(), z.null()]).optional(),
  dueDate: z.union([z.string(), z.null()]).optional(),
  priority: z.enum(["low", "medium", "high"]).optional(),
})

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await requireDevAccess(req, "tasks:write")
  if (guard.error) return guard.error
  const ctx = guard.ctx!

  const { id } = await params
  const body = await req.json().catch(() => ({}))
  const parsed = patchSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  try {
    if (parsed.data.status === "completed") {
      const task = await completeTask(ctx.tenant.id, id, ctx.user.id)
      return json({ task })
    }
    const task = await updateTask(ctx.tenant.id, id, {
      title: parsed.data.title,
      description: parsed.data.description,
      status: parsed.data.status as TaskStatus | undefined,
      assignedTo: parsed.data.assignedTo,
      dueDate: parsed.data.dueDate,
      priority: parsed.data.priority as TaskPriority | undefined,
    })
    return json({ task })
  } catch (e: any) {
    return errorResponse(e?.message || "Failed to update task", 400)
  }
}
