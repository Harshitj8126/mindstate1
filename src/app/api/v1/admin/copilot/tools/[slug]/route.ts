import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { assertCanAccess } from "@/lib/admin/rbac-service"
import { getToolDetail, updateToolExamples, updateToolDescription, updateToolDestructive, updateToolRequiresConfirmation, updateToolRbacRoles } from "@/lib/admin/copilot-tool-admin-service"

export async function GET(req: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "copilot_tools", "read")
  const { slug } = await params
  const tool = await getToolDetail(slug)
  if (!tool) return adminErrorResponse("Tool not found", 404)
  return adminJson({ tool })
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "copilot_tools", "write")
  const { slug } = await params
  const body = await req.json().catch(() => ({}))
  if (body.examples !== undefined) await updateToolExamples(ctx, slug, body.examples)
  if (body.description !== undefined) await updateToolDescription(ctx, slug, body.description)
  if (body.destructive !== undefined) await updateToolDestructive(ctx, slug, body.destructive)
  if (body.requiresConfirmation !== undefined) await updateToolRequiresConfirmation(ctx, slug, body.requiresConfirmation)
  if (body.rbacRoles !== undefined && ctx.adminUser.role === "super_admin") await updateToolRbacRoles(ctx, slug, body.rbacRoles)
  return adminJson({ success: true })
}
