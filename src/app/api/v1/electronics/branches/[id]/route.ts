import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { updateBranch, deactivateBranch } from "@/lib/elec-erp/branch-service"
export const runtime = "nodejs"

const patchSchema = z.object({
  branchCode: z.string().optional(),
  name: z.string().optional(),
  branchType: z.string().optional(),
  address: z.string().optional().nullable(),
  state: z.string().optional().nullable(),
  gstin: z.string().optional().nullable(),
  contactPerson: z.string().optional().nullable(),
  contactPhone: z.string().optional().nullable(),
  isActive: z.boolean().optional(),
})

// ─── PATCH /api/v1/electronics/branches/[id] ────────────────────────────────
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = patchSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const branch = await updateBranch(ctx.tenant.id, id, parsed.data)
    return json({ branch })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to update branch", 422)
  }
}

// ─── DELETE /api/v1/electronics/branches/[id] ──────────────────────────────
// deactivateBranch
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    const result = await deactivateBranch(ctx.tenant.id, id)
    return json({ result })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to deactivate branch", 422)
  }
}
