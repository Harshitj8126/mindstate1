import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { db } from "@/lib/db"

export async function GET(req: NextRequest) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  const points = []
  for (let i = 29; i >= 0; i--) {
    const date = new Date(Date.now() - i * 24 * 60 * 60 * 1000)
    let mrr = 0
    try {
      const subs = await db.subscription.findMany({ where: { status: { in: ["active", "trialing"] } }, select: { amount: true } })
      mrr = subs.reduce((sum, s) => sum + (s.amount || 0), 0)
    } catch {}
    points.push({ date: date.toISOString().slice(0, 10), mrr })
  }
  return adminJson({ points })
}
