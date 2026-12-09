import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { updateBranch, deactivateBranch, checkBranchHasOpenInvoices } from "@/lib/msme-erp/branch-service"
export const runtime = "nodejs"

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  try {
    const branch = await updateBranch(ctx.tenant.id, id, body)
    return json({ branch })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to update branch", 422)
  }
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    // Pre-check: warn if the branch has open invoices.
    const openCheck = await checkBranchHasOpenInvoices(ctx.tenant.id, id)
    if (openCheck.hasOpen) {
      return errorResponse(openCheck.reason || "Branch has open invoices", 422)
    }
    await deactivateBranch(ctx.tenant.id, id)
    return json({ ok: true })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to deactivate branch", 422)
  }
}
