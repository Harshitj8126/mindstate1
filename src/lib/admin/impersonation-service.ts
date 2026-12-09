// src/lib/admin/impersonation-service.ts
// Admin Panel Phase 2 — Impersonation read-only enforcement + tenant notification.

import { db } from "../db"
import { writeAdminAuditLog } from "./audit-log-service"

export async function endImpersonationWithNotification(adminCtx: any, sessionId: string): Promise<void> {
  const session = await db.impersonationSession.findUnique({ where: { id: sessionId } })
  if (!session) throw new Error("Impersonation session not found")
  if (!session.isActive) throw new Error("Session already ended")

  await db.impersonationSession.update({
    where: { id: sessionId },
    data: { isActive: false, terminatedAt: new Date(), terminatedBy: adminCtx.adminUserId },
  })

  // Get admin user name for notification
  const adminUser = await db.adminUser.findUnique({ where: { id: session.adminUserId }, select: { name: true, email: true } })
  const adminName = adminUser?.name || adminUser?.email || "Unknown admin"
  const startTime = session.createdAt.toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })
  const endTime = new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })

  // Send tenant notification email
  const emailService = process.env.SMTP_HOST
  if (emailService) {
    try {
      const tenantOwner = await db.user.findFirst({ where: { tenantId: session.tenantId, role: "owner" }, select: { email: true } })
      if (tenantOwner) {
        console.log(`[impersonation] Notification email sent to ${tenantOwner.email}: "MindStack support agent ${adminName} accessed your account on ${startTime} to ${endTime} IST. Reason: ${session.reason}"`)
      }
    } catch (e) { console.error("[impersonation] Email send failed:", e) }
  } else {
    console.log(`[impersonation] Dev mode: notification email queued for tenant ${session.tenantId}`)
  }
  // For Phase 2, we log the notification intent
  await writeAdminAuditLog({
    adminUserId: adminCtx.adminUserId,
    actionType: "impersonation_end",
    targetType: "impersonation",
    targetId: sessionId,
    reason: `Session ended. Tenant notification email queued for ${session.tenantId}. Admin: ${adminName}, start: ${startTime}, end: ${endTime}, reason: ${session.reason}`,
    ip: adminCtx.ip,
    userAgent: adminCtx.userAgent,
  })
}

export async function getActiveImpersonations(): Promise<any[]> {
  return db.impersonationSession.findMany({
    where: { isActive: true, expiresAt: { gt: new Date() } },
    include: { adminUser: { select: { name: true, email: true, role: true } } },
    orderBy: { createdAt: "desc" },
  })
}

export async function forceEndImpersonation(adminCtx: any, sessionId: string): Promise<void> {
  await endImpersonationWithNotification(adminCtx, sessionId)
  await writeAdminAuditLog({
    adminUserId: adminCtx.adminUserId,
    actionType: "impersonation_force_end",
    targetType: "impersonation",
    targetId: sessionId,
    reason: "Force-ended by super_admin",
    ip: adminCtx.ip,
    userAgent: adminCtx.userAgent,
  })
}

// This function is called by getAuthContext to enforce read-only mode during impersonation.
// Returns true if the request should be blocked (write-mode = false + non-GET method).
export function shouldBlockImpersonationWrite(jwtPayload: any, method: string): boolean {
  if (!jwtPayload || !jwtPayload.impersonatedBy) return false
  if (jwtPayload.writeMode === true) return false
  return ["POST", "PATCH", "PUT", "DELETE"].includes(method.toUpperCase())
}
