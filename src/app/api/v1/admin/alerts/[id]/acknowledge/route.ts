import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { db } from "@/lib/db"

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  const { id } = await params
  await db.systemAlert.update({ where: { id }, data: { status: "acknowledged", acknowledgedBy: ctx.adminUser.id, acknowledgedAt: new Date() } })
  return adminJson({ success: true })
}
