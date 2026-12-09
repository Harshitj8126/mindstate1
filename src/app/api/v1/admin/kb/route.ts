import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { listArticles, createArticle } from "@/lib/admin/kb-service"

export async function GET(req: NextRequest) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "kb", "read")
  const sp = req.nextUrl.searchParams
  const result = await listArticles({ category: sp.get("category") || undefined, search: sp.get("search") || undefined }, { limit: Number(sp.get("limit") || 50), offset: Number(sp.get("offset") || 0) })
  return adminJson(result)
}

export async function POST(req: NextRequest) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "kb", "write")
  const body = await req.json().catch(() => ({}))
  const article = await createArticle(ctx, body)
  return adminJson({ article }, 201)
}
