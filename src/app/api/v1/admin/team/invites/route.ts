// src/app/api/v1/admin/team/invites/route.ts
// GET — list pending invites (default) or any status, with pagination.

import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { db } from "@/lib/db"

export async function GET(req: NextRequest) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "team", "read")

  const sp = req.nextUrl.searchParams
  const status = sp.get("status") || "pending"
  const limit = Number(sp.get("limit") || 50)
  const offset = Number(sp.get("offset") || 0)

  // The TeamInvite table is shared between admin invites (system tenant)
  // and tenant invites. We filter by status only here — the admin team page
  // shows ALL pending invites (since admin invites all use the system tenant).
  // We use the audit log to identify which invites were triggered by AdminUsers
  // (vs tenant-side User inviter).
  const [invites, total] = await Promise.all([
    db.teamInvite.findMany({
      where: { status },
      orderBy: { createdAt: "desc" },
      take: limit,
      skip: offset,
      select: {
        id: true, email: true, role: true, scope: true, status: true,
        createdAt: true, expiresAt: true, acceptedAt: true,
      },
    }),
    db.teamInvite.count({ where: { status } }),
  ])

  // Enrich with inviter name from audit log (only admin-triggered invites have one).
  // Tenant-triggered invites show "Unknown" because they were triggered by a User, not an AdminUser.
  const enriched = await Promise.all(
    invites.map(async (inv) => {
      const audit = await db.adminAuditLog.findFirst({
        where: { actionType: "team_invite", targetId: inv.id },
        select: { adminUser: { select: { name: true, email: true } } },
      })
      let scopeObj: any = null
      if (inv.scope) {
        try { scopeObj = JSON.parse(inv.scope) } catch { scopeObj = null }
      }
      return {
        id: inv.id,
        email: inv.email,
        role: inv.role,
        scope: scopeObj,
        status: inv.status,
        createdAt: inv.createdAt.toISOString(),
        expiresAt: inv.expiresAt.toISOString(),
        acceptedAt: inv.acceptedAt ? inv.acceptedAt.toISOString() : null,
        inviterName: audit?.adminUser?.name || "Unknown",
        inviterEmail: audit?.adminUser?.email || null,
      }
    }),
  )

  return adminJson({ rows: enriched, total })
}
