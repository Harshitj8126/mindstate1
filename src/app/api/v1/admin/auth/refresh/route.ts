import { NextRequest } from "next/server"
import { adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { db } from "@/lib/db"
import { verifyAdminRefreshToken, signAdminJwt, signAdminRefreshToken } from "@/lib/admin/auth-service"

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}))
  const { refreshToken } = body
  if (!refreshToken) return adminErrorResponse("Refresh token required", 400)
  const result = verifyAdminRefreshToken(refreshToken)
  if (!result) return adminErrorResponse("Invalid refresh token", 401)

  const adminUser = await db.adminUser.findUnique({ where: { id: result.adminUserId } })
  if (!adminUser || !adminUser.isActive) return adminErrorResponse("Account deactivated", 401)

  const scope = adminUser.scope ? JSON.parse(adminUser.scope) : null
  const jwt = signAdminJwt({ adminUserId: adminUser.id, role: adminUser.role, scope })
  const newRefreshToken = signAdminRefreshToken(adminUser.id)
  return adminJson({ jwt, refreshToken: newRefreshToken })
}
