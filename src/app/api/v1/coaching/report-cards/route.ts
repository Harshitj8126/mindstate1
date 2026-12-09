import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { db } from "@/lib/db"
import { generateReportCard } from "@/lib/coaching-erp/report-card-service"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") {
    return errorResponse("Coaching module is only available for coaching institutes", 403)
  }
  const studentId = req.nextUrl.searchParams.get("studentId") || undefined
  const academicYear = req.nextUrl.searchParams.get("academicYear") || undefined
  const term = req.nextUrl.searchParams.get("term") || undefined
  const limit = req.nextUrl.searchParams.get("limit") ? parseInt(req.nextUrl.searchParams.get("limit")!, 10) : 100
  const offset = req.nextUrl.searchParams.get("offset") ? parseInt(req.nextUrl.searchParams.get("offset")!, 10) : 0
  const where: any = { tenantId: ctx.tenant.id }
  if (studentId) where.studentId = studentId
  if (academicYear) where.academicYear = academicYear
  if (term) where.term = term
  const [rows, total] = await Promise.all([
    db.coachReportCard.findMany({
      where,
      include: { student: { select: { id: true, name: true, courseName: true } } },
      orderBy: { generatedAt: "desc" },
      take: Math.min(limit, 500),
      skip: offset,
    }),
    db.coachReportCard.count({ where }),
  ])
  return json({ rows, total, limit, offset })
}

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") {
    return errorResponse("Coaching module is only available for coaching institutes", 403)
  }
  const body = await req.json().catch(() => ({}))
  if (!body.studentId || !body.academicYear || !body.term) {
    return errorResponse("studentId, academicYear, term are required", 422)
  }
  try {
    const rc = await generateReportCard(ctx.tenant.id, body)
    return json({ reportCard: rc }, 201)
  } catch (e: any) {
    return errorResponse(e.message || "Failed to generate report card", 400)
  }
}
