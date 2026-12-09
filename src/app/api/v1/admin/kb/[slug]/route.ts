import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { getArticleDetail, updateArticle } from "@/lib/admin/kb-service"

export async function GET(req: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "kb", "read")
  const { slug } = await params
  const article = await getArticleDetail(slug)
  if (!article) return adminErrorResponse("Article not found", 404)
  return adminJson({ article })
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "kb", "write")
  const { slug } = await params
  const body = await req.json().catch(() => ({}))
  try { const article = await updateArticle(ctx, slug, body); return adminJson({ article }) }
  catch (e: any) { return adminErrorResponse(e.message, 400) }
}
