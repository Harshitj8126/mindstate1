import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { createBranch, getBranches } from "@/lib/msme-erp/branch-service"
export const runtime = "nodejs"

const schema = z.object({
  branchCode: z.string(),
  name: z.string(),
  branchType: z.enum(["factory", "sales_office", "godown", "warehouse", "head_office"]),
  address: z.string().optional(),
  state: z.string().optional(),
  gstin: z.string().optional(),
  contactPerson: z.string().optional(),
  contactPhone: z.string().optional(),
})

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const url = new URL(req.url)
  const branchType = url.searchParams.get("branchType") || undefined
  const branches = await getBranches(ctx.tenant.id, branchType)
  return json({ branches })
}

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const branch = await createBranch(ctx.tenant.id, parsed.data)
    return json({ branch }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to create branch", 422)
  }
}
