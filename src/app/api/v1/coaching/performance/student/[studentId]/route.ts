import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getStudentPerformance, getSubjectWiseTrends, getTopicWiseMastery } from "@/lib/coaching-erp/performance-service"

export async function GET(req: NextRequest, { params }: { params: Promise<{ studentId: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") {
    return errorResponse("Coaching module is only available for coaching institutes", 403)
  }
  const { studentId } = await params
  const fromDate = req.nextUrl.searchParams.get("fromDate") || undefined
  const toDate = req.nextUrl.searchParams.get("toDate") || undefined
  const subject = req.nextUrl.searchParams.get("subject") || undefined
  const lastNExams = req.nextUrl.searchParams.get("lastNExams") ? parseInt(req.nextUrl.searchParams.get("lastNExams")!, 10) : 6
  try {
    const [overall, trends, mastery] = await Promise.all([
      getStudentPerformance(ctx.tenant.id, studentId, { fromDate, toDate }),
      getSubjectWiseTrends(ctx.tenant.id, studentId, lastNExams),
      subject ? getTopicWiseMastery(ctx.tenant.id, studentId, subject) : Promise.resolve(null),
    ])
    return json({ overall, trends, mastery })
  } catch (e: any) {
    return errorResponse(e.message || "Failed to fetch performance", 400)
  }
}
