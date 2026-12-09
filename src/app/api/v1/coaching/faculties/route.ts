import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { listFaculties, createFaculty } from "@/lib/coaching-erp/faculty-service"

// ─── GET /api/v1/coaching/faculties ────────────────────────────────────────
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)

  const branchId = req.nextUrl.searchParams.get("branchId") || undefined
  const subject = req.nextUrl.searchParams.get("subject") || undefined
  const isActive = req.nextUrl.searchParams.get("isActive")
  const search = req.nextUrl.searchParams.get("search") || undefined
  const limit = req.nextUrl.searchParams.get("limit") ? Number(req.nextUrl.searchParams.get("limit")) : 100
  const offset = req.nextUrl.searchParams.get("offset") ? Number(req.nextUrl.searchParams.get("offset")) : 0

  const result = await listFaculties(ctx.tenant.id, {
    branchId, subject,
    isActive: isActive === null || isActive === undefined ? undefined : isActive === "true",
    search, limit, offset,
  })
  return json(result)
}

// ─── POST /api/v1/coaching/faculties ───────────────────────────────────────
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)

  const body = await req.json().catch(() => ({}))
  try {
    const faculty = await createFaculty(ctx.tenant.id, {
      name: body.name,
      phone: body.phone,
      email: body.email,
      subjects: body.subjects || [],
      batches: body.batches,
      branchId: body.branchId,
      joiningDate: body.joiningDate,
      employmentType: body.employmentType,
      payoutType: body.payoutType,
      payoutAmount: body.payoutAmount,
      bankAccount: body.bankAccount,
      panNumber: body.panNumber,
      availability: body.availability,
    })
    return json({ faculty }, 201)
  } catch (e: any) {
    return errorResponse(e.message || "Failed to create faculty", 422)
  }
}
