import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { listBranches, createBranch } from "@/lib/coaching-erp/branch-service"

// ─── GET /api/v1/coaching/branches ─────────────────────────────────────────
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)
  const status = req.nextUrl.searchParams.get("status") || undefined
  const isFranchise = req.nextUrl.searchParams.get("isFranchise")
  const city = req.nextUrl.searchParams.get("city") || undefined
  const search = req.nextUrl.searchParams.get("search") || undefined
  const limit = req.nextUrl.searchParams.get("limit") ? Number(req.nextUrl.searchParams.get("limit")) : 100
  const offset = req.nextUrl.searchParams.get("offset") ? Number(req.nextUrl.searchParams.get("offset")) : 0
  const result = await listBranches(ctx.tenant.id, {
    status,
    isFranchise: isFranchise === undefined ? undefined : isFranchise === "true",
    city, search, limit, offset,
  })
  return json(result)
}

// ─── POST /api/v1/coaching/branches ────────────────────────────────────────
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)
  const body = await req.json().catch(() => ({}))
  try {
    const branch = await createBranch(ctx.tenant.id, {
      name: body.name,
      address: body.address,
      city: body.city,
      state: body.state,
      phone: body.phone,
      email: body.email,
      managerId: body.managerId,
      isFranchise: body.isFranchise,
      franchiseOwnerName: body.franchiseOwnerName,
      franchiseOwnerPhone: body.franchiseOwnerPhone,
      royaltyPercent: body.royaltyPercent,
      gstNumber: body.gstNumber,
    })
    return json({ branch }, 201)
  } catch (e: any) {
    return errorResponse(e.message || "Failed to create branch", 422)
  }
}
