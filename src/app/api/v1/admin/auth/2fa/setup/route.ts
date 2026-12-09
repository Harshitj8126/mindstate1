import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { db } from "@/lib/db"
import { generateTwoFactorSecret } from "@/lib/admin/auth-service"
import { writeAdminAuditLog } from "@/lib/admin/audit-log-service"

export async function POST(req: NextRequest) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  const { secret, qrCodeUrl } = generateTwoFactorSecret()
  await db.adminUser.update({ where: { id: ctx.adminUser.id }, data: { twoFactorSecret: secret } })
  await writeAdminAuditLog({
    adminUserId: ctx.adminUser.id,
    actionType: "2fa_setup",
    targetType: "session",
    targetId: ctx.adminUser.id,
    reason: "2FA setup initiated",
    ip: ctx.ip,
    userAgent: ctx.userAgent,
  })
  return adminJson({ secret, qrCodeUrl })
}
