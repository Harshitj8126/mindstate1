// ════════════════════════════════════════════════════════════════════════════
// PHASE 6 — TASK SERVICE
//
// Tasks are the lightweight standalone to-do list — optionally linked to a
// conversation or ticket but usable without either. Tasks are NOT a
// substitute for tickets; they're the small to-do list a teammate keeps
// alongside their tickets ("call back tomorrow", "follow up next week",
// "ship replacement"). Tasks do NOT have a ticket-number-style sequence —
// they're CRUD-only.
//
// There is NO businessType gate anywhere in this file.
// ════════════════════════════════════════════════════════════════════════════

import { db } from "./db"

// ─── Types ────────────────────────────────────────────────────────────────

export type TaskStatus = "open" | "in_progress" | "completed" | "cancelled"
export type TaskPriority = "low" | "medium" | "high"

export interface TaskCreateInput {
  title: string
  description?: string | null
  assignedTo?: string | null
  assignedBy?: string | null
  dueDate?: string | null
  priority?: TaskPriority
  conversationId?: string | null
  ticketId?: string | null
  createdBy?: string | null
}

export interface TaskUpdateInput {
  title?: string
  description?: string | null
  status?: TaskStatus
  assignedTo?: string | null
  dueDate?: string | null
  priority?: TaskPriority
}

export interface TaskListFilters {
  status?: TaskStatus
  assignedTo?: string
  dueBefore?: string
  conversationId?: string
  ticketId?: string
  page?: number
  pageSize?: number
}

export interface SerializedTask {
  id: string
  tenantId: string
  title: string
  description: string | null
  status: string
  assignedTo: string | null
  assignedBy: string | null
  dueDate: string | null
  priority: string
  conversationId: string | null
  ticketId: string | null
  completedAt: string | null
  completedBy: string | null
  createdBy: string | null
  createdAt: string
  updatedAt: string
}

// ─── Helpers ──────────────────────────────────────────────────────────────

function serializeTask(row: any): SerializedTask {
  return {
    id: row.id,
    tenantId: row.tenantId,
    title: row.title,
    description: row.description,
    status: row.status,
    assignedTo: row.assignedTo,
    assignedBy: row.assignedBy,
    dueDate: row.dueDate ? row.dueDate.toISOString() : null,
    priority: row.priority,
    conversationId: row.conversationId,
    ticketId: row.ticketId,
    completedAt: row.completedAt ? row.completedAt.toISOString() : null,
    completedBy: row.completedBy,
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

// ─── Create ──────────────────────────────────────────────────────────────

export async function createTask(
  tenantId: string,
  data: TaskCreateInput
): Promise<SerializedTask> {
  const title = data.title?.trim()
  if (!title) throw new Error("Task title is required")

  const task = await db.task.create({
    data: {
      tenantId,
      title,
      description: data.description ?? null,
      status: "open",
      assignedTo: data.assignedTo ?? null,
      assignedBy: data.assignedBy ?? null,
      dueDate: data.dueDate ? new Date(data.dueDate) : null,
      priority: data.priority || "medium",
      conversationId: data.conversationId ?? null,
      ticketId: data.ticketId ?? null,
      createdBy: data.createdBy ?? null,
    },
  })

  return serializeTask(task)
}

// ─── Update ───────────────────────────────────────────────────────────────

export async function updateTask(
  tenantId: string,
  taskId: string,
  data: TaskUpdateInput
): Promise<SerializedTask> {
  const existing = await db.task.findFirst({
    where: { id: taskId, tenantId },
  })
  if (!existing) throw new Error("Task not found")

  const updateData: any = {}
  if (data.title !== undefined) updateData.title = data.title.trim()
  if (data.description !== undefined) updateData.description = data.description
  if (data.status !== undefined) updateData.status = data.status
  if (data.assignedTo !== undefined) updateData.assignedTo = data.assignedTo
  if (data.dueDate !== undefined) {
    updateData.dueDate = data.dueDate ? new Date(data.dueDate) : null
  }
  if (data.priority !== undefined) updateData.priority = data.priority

  const updated = await db.task.update({
    where: { id: taskId },
    data: updateData,
  })

  return serializeTask(updated)
}

export async function completeTask(
  tenantId: string,
  taskId: string,
  userId: string
): Promise<SerializedTask> {
  const existing = await db.task.findFirst({
    where: { id: taskId, tenantId },
  })
  if (!existing) throw new Error("Task not found")

  const now = new Date()
  const updated = await db.task.update({
    where: { id: taskId },
    data: {
      status: "completed",
      completedAt: now,
      completedBy: userId,
    },
  })

  return serializeTask(updated)
}

// ─── List / detail ────────────────────────────────────────────────────────

export async function listTasks(
  tenantId: string,
  filters: TaskListFilters = {}
): Promise<{
  tasks: SerializedTask[]
  total: number
  page: number
  pageSize: number
  totalPages: number
}> {
  const page = Math.max(1, filters.page || 1)
  const pageSize = Math.min(200, Math.max(1, filters.pageSize || 50))

  const where: any = { tenantId }
  if (filters.status) where.status = filters.status
  if (filters.assignedTo) where.assignedTo = filters.assignedTo
  if (filters.conversationId) where.conversationId = filters.conversationId
  if (filters.ticketId) where.ticketId = filters.ticketId
  if (filters.dueBefore) where.dueDate = { lte: new Date(filters.dueBefore) }

  const [rows, total] = await Promise.all([
    db.task.findMany({
      where,
      orderBy: [
        { completedAt: "asc" },
        { dueDate: "asc" },
        { createdAt: "desc" },
      ],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    db.task.count({ where }),
  ])

  return {
    tasks: rows.map(serializeTask),
    total,
    page,
    pageSize,
    totalPages: Math.ceil(total / pageSize),
  }
}

export async function getTask(
  tenantId: string,
  taskId: string
): Promise<SerializedTask | null> {
  const task = await db.task.findFirst({
    where: { id: taskId, tenantId },
  })
  if (!task) return null
  return serializeTask(task)
}
