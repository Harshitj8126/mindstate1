import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { discardLearningPair } from "@/lib/admin/ai-employee-admin-service"

export async function POST(req: NextRequest, { params }: { params: Promise<{ pairId: string }> }) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "ai_employees", "write")
  const { pairId } = await params
  try { await discardLearningPair(ctx, pairId); return adminJson({ success: true }) }
  catch (e: any) { return adminErrorResponse(e.message, 400) }
}
