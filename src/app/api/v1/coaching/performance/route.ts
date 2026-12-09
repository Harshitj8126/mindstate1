import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { db } from "@/lib/db"

// ─── GET /api/v1/coaching/performance ──────────────────────────────────────
// Overall performance summary across all batches.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") {
    return errorResponse("Coaching module is only available for coaching institutes", 403)
  }
  const batches = await db.coachingBatch.count({ where: { tenantId: ctx.tenant.id } })
  const students = await db.coachingStudent.count({ where: { tenantId: ctx.tenant.id } })
  const exams = await db.coachExam.count({ where: { tenantId: ctx.tenant.id } })
  const attempts = await db.coachAttempt.count({ where: { tenantId: ctx.tenant.id, status: "published" } })
  const reportCards = await db.coachReportCard.count({ where: { tenantId: ctx.tenant.id, status: "published" } })
  return json({ batches, students, exams, attempts, reportCards })
}
