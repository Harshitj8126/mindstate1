import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getTask, updateTask, type TaskStatus, type TaskPriority } from "@/lib/task-service"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/tasks/[id] — task detail.
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  const task = await getTask(ctx.tenant.id, id)
  if (!task) return errorResponse("Task not found", 404)
  return json({ task })
}

// PATCH /api/v1/tasks/[id] — update a task.
//
// Body (any subset): { title, description, status, assignedTo, dueDate,
//                      priority }
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  const body = await req.json().catch(() => ({}))
  if (!body || typeof body !== "object") return errorResponse("Invalid JSON body", 400)

  try {
    const task = await updateTask(ctx.tenant.id, id, {
      title: body.title,
      description: body.description,
      status: body.status as TaskStatus | undefined,
      assignedTo: body.assignedTo === undefined ? undefined : (body.assignedTo === null ? null : String(body.assignedTo)),
      dueDate: body.dueDate,
      priority: body.priority as TaskPriority | undefined,
    })
    return json({ task })
  } catch (e: any) {
    const msg = e?.message || "Failed to update task"
    const status = /not found/i.test(msg) ? 404 : 400
    return errorResponse(msg, status)
  }
}
