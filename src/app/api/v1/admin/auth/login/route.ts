import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { db } from "@/lib/db"
import { verifyAdminPassword, signAdminJwt, signAdminRefreshToken, verifyTwoFactorToken } from "@/lib/admin/auth-service"

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}))
  const { email, password, twoFactorToken } = body
  if (!email || !password) return adminErrorResponse("Email and password required", 400)

  const adminUser = await db.adminUser.findUnique({ where: { email } })
  if (!adminUser) return adminErrorResponse("Invalid credentials", 401)
  if (!adminUser.isActive) return adminErrorResponse("Account deactivated", 401)

  if (!verifyAdminPassword(password, adminUser.hashedPassword)) {
    return adminErrorResponse("Invalid credentials", 401)
  }

  if (adminUser.twoFactorEnabled) {
    if (!twoFactorToken) return adminErrorResponse("2FA token required", 401)
    if (!adminUser.twoFactorSecret || !verifyTwoFactorToken(adminUser.twoFactorSecret, twoFactorToken)) {
      return adminErrorResponse("Invalid 2FA token", 401)
    }
  }

  await db.adminUser.update({ where: { id: adminUser.id }, data: { lastLogin: new Date() } })

  const scope = adminUser.scope ? JSON.parse(adminUser.scope) : null
  const jwt = signAdminJwt({ adminUserId: adminUser.id, role: adminUser.role, scope })
  const refreshToken = signAdminRefreshToken(adminUser.id)

  return adminJson({
    jwt,
    refreshToken,
    adminUser: {
      id: adminUser.id,
      email: adminUser.email,
      name: adminUser.name,
      role: adminUser.role,
      scope,
      twoFactorEnabled: adminUser.twoFactorEnabled,
    },
  })
}
