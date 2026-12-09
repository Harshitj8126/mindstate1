import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { createBranch, getBranches } from "@/lib/elec-erp/branch-service"
export const runtime = "nodejs"

const createSchema = z.object({
  branchCode: z.string().min(1, "branchCode is required"),
  name: z.string().min(1, "name is required"),
  branchType: z.string().optional(),
  address: z.string().optional().nullable(),
  state: z.string().optional().nullable(),
  gstin: z.string().optional().nullable(),
  contactPerson: z.string().optional().nullable(),
  contactPhone: z.string().optional().nullable(),
})

// ─── GET /api/v1/electronics/branches ──────────────────────────────────────
// list (filter: branchType)
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const branchType = req.nextUrl.searchParams.get("branchType") || undefined
  try {
    const branches = await getBranches(ctx.tenant.id, branchType)
    return json({ branches })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to list branches", 422)
  }
}

// ─── POST /api/v1/electronics/branches ──────────────────────────────────────
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = createSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const branch = await createBranch(ctx.tenant.id, parsed.data)
    return json({ branch }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to create branch", 422)
  }
}
