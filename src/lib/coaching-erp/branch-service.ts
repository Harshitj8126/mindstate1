// src/lib/coaching-erp/branch-service.ts
//
// Phase 2 — Coaching ERP Operations Core
// Branch service: CRUD, suspend, P&L delegation, branch users (role isolation).
//
// See: backups/COACHING-ERP-20261008/PRD-v1.md §4.5 (Phase 2 lib files)
//      backups/COACHING-ERP-20261008/MASTER-PROMPT.md Step 2.2 (branch-service)

import { db } from "../db"
import { logEvent } from "../api-helpers"

// ─── Types ──────────────────────────────────────────────────────────────────

export interface CreateBranchInput {
  name: string
  address?: string | null
  city?: string | null
  state?: string | null
  phone?: string | null
  email?: string | null
  managerId?: string | null
  isFranchise?: boolean
  franchiseOwnerName?: string | null
  franchiseOwnerPhone?: string | null
  royaltyPercent?: number
  gstNumber?: string | null
}

export interface ListBranchFilter {
  status?: string
  isFranchise?: boolean
  city?: string
  search?: string
  limit?: number
  offset?: number
}

export interface AddBranchUserInput {
  branchId: string
  userId: string
  role?: string         // branch_admin|faculty|staff
  canViewPnL?: boolean
  canEditFees?: boolean
  canEditAttendance?: boolean
}

// ─── createBranch ────────────────────────────────────────────────────────────
export async function createBranch(tenantId: string, input: CreateBranchInput) {
  if (!input.name) throw new Error("Branch name is required")

  const branch = await db.coachBranch.create({
    data: {
      tenantId,
      name: input.name,
      address: input.address ?? null,
      city: input.city ?? null,
      state: input.state ?? null,
      phone: input.phone ?? null,
      email: input.email ?? null,
      managerId: input.managerId ?? null,
      isFranchise: input.isFranchise ?? false,
      franchiseOwnerName: input.franchiseOwnerName ?? null,
      franchiseOwnerPhone: input.franchiseOwnerPhone ?? null,
      royaltyPercent: input.royaltyPercent ?? 15,
      gstNumber: input.gstNumber ?? null,
      status: "active",
    },
  })

  await logEvent({
    tenantId,
    eventType: "coaching_branch_created",
    properties: { branchId: branch.id, name: input.name, isFranchise: input.isFranchise ?? false },
  })
  return branch
}

// ─── listBranches ──────────────────────────────────────────────────────────
export async function listBranches(tenantId: string, filter: ListBranchFilter = {}) {
  const where: any = { tenantId }
  if (filter.status) where.status = filter.status
  if (filter.isFranchise !== undefined) where.isFranchise = filter.isFranchise
  if (filter.city) where.city = filter.city
  if (filter.search) {
    where.OR = [
      { name: { contains: filter.search } },
      { city: { contains: filter.search } },
      { address: { contains: filter.search } },
    ]
  }
  const limit = Math.min(filter.limit ?? 100, 500)
  const offset = filter.offset ?? 0
  const [rows, total] = await Promise.all([
    db.coachBranch.findMany({
      where,
      include: {
        _count: { select: { faculties: true, branchUsers: true, batches: true } },
      },
      orderBy: { createdAt: "desc" },
      take: limit,
      skip: offset,
    }),
    db.coachBranch.count({ where }),
  ])
  return { rows, total, limit, offset }
}

// ─── getBranch ────────────────────────────────────────────────────────────
export async function getBranch(tenantId: string, id: string) {
  const branch = await db.coachBranch.findFirst({
    where: { id, tenantId },
    include: {
      _count: { select: { faculties: true, branchUsers: true, batches: true, royalties: true } },
    },
  })
  return branch
}

// ─── updateBranch ────────────────────────────────────────────────────────────
export async function updateBranch(tenantId: string, id: string, patch: Partial<CreateBranchInput> & { status?: string }) {
  const branch = await db.coachBranch.findFirst({ where: { id, tenantId }, select: { id: true } })
  if (!branch) throw new Error("Branch not found")
  const data: any = {}
  for (const k of Object.keys(patch)) {
    if (patch[k as keyof typeof patch] !== undefined) {
      // @ts-ignore
      data[k] = patch[k as keyof typeof patch]
    }
  }
  return db.coachBranch.update({ where: { id }, data })
}

// ─── suspendBranch ────────────────────────────────────────────────────────────
export async function suspendBranch(tenantId: string, id: string) {
  const branch = await db.coachBranch.findFirst({ where: { id, tenantId }, select: { id: true, name: true, status: true } })
  if (!branch) throw new Error("Branch not found")
  if (branch.status === "suspended") throw new Error("Branch is already suspended")

  const updated = await db.coachBranch.update({
    where: { id },
    data: { status: "suspended" },
  })

  await logEvent({
    tenantId,
    eventType: "coaching_branch_suspended",
    properties: { branchId: id, name: branch.name },
  })
  return updated
}

// ─── getBranchPnL ────────────────────────────────────────────────────────────
// Delegates to branch-pnl-service.getBranchNetProfit (dynamic import to avoid
// a circular dependency — branch-pnl-service may import this module in Phase 3+).
export async function getBranchPnL(tenantId: string, branchId: string, period: string) {
  const { getBranchNetProfit } = await import("./branch-pnl-service")
  return getBranchNetProfit(tenantId, branchId, period)
}

// ─── addBranchUser ────────────────────────────────────────────────────────────
export async function addBranchUser(tenantId: string, input: AddBranchUserInput) {
  const [branch, user] = await Promise.all([
    db.coachBranch.findFirst({ where: { id: input.branchId, tenantId }, select: { id: true } }),
    db.user.findFirst({ where: { id: input.userId, tenantId }, select: { id: true } }),
  ])
  if (!branch) throw new Error("Branch not found in this tenant")
  if (!user) throw new Error("User not found in this tenant")

  const branchUser = await db.coachBranchUser.upsert({
    where: {
      branchId_userId: { branchId: input.branchId, userId: input.userId },
    },
    update: {
      role: input.role || "staff",
      canViewPnL: input.canViewPnL ?? false,
      canEditFees: input.canEditFees ?? false,
      canEditAttendance: input.canEditAttendance ?? false,
    },
    create: {
      tenantId,
      branchId: input.branchId,
      userId: input.userId,
      role: input.role || "staff",
      canViewPnL: input.canViewPnL ?? false,
      canEditFees: input.canEditFees ?? false,
      canEditAttendance: input.canEditAttendance ?? false,
    },
  })

  await logEvent({
    tenantId,
    eventType: "coaching_branch_user_added",
    properties: { branchId: input.branchId, userId: input.userId, role: input.role || "staff" },
  })
  return branchUser
}

// ─── removeBranchUser ────────────────────────────────────────────────────────
export async function removeBranchUser(tenantId: string, branchId: string, userId: string) {
  const existing = await db.coachBranchUser.findFirst({
    where: { branchId, userId, tenantId },
    select: { id: true },
  })
  if (!existing) throw new Error("Branch user not found")
  await db.coachBranchUser.delete({ where: { id: existing.id } })
  await logEvent({
    tenantId,
    eventType: "coaching_branch_user_removed",
    properties: { branchId, userId },
  })
  return { removed: true }
}

// ─── listBranchUsers ──────────────────────────────────────────────────────────
export async function listBranchUsers(tenantId: string, branchId: string) {
  const rows = await db.coachBranchUser.findMany({
    where: { tenantId, branchId },
    include: { branch: { select: { id: true, name: true } } },
    orderBy: { createdAt: "desc" },
  })

  // Hydrate user info
  const userIds = rows.map((r) => r.userId)
  const users = await db.user.findMany({
    where: { id: { in: userIds } },
    select: { id: true, name: true, email: true, role: true },
  })
  const userMap = new Map(users.map((u) => [u.id, u]))
  return rows.map((r) => ({
    ...r,
    user: userMap.get(r.userId) || null,
  }))
}
