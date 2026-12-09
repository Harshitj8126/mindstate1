import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { z } from "zod"
import { updateLicense, listLicenses } from "@/lib/restaurant-erp/compliance-service"

export const runtime = "nodejs"
export const maxDuration = 15

// ─── GET /api/v1/restaurant/compliance/licenses/[id] ──────────────────────
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse("Restaurant module is only available for restaurant businesses", 403)
  }
  const { id } = await params

  // listLicenses filters by tenantId; we filter further by id
  const { licenses } = await listLicenses(ctx.tenant.id)
  const license = licenses.find((l) => l.id === id)
  if (!license) return errorResponse("License not found", 404)
  return json({ license })
}

// ─── PATCH /api/v1/restaurant/compliance/licenses/[id] ─────────────────────
const updateLicenseSchema = z.object({
  branchId: z.string().optional().nullable(),
  licenseType: z.string().optional(),
  licenseNumber: z.string().optional(),
  issuingAuthority: z.string().optional().nullable(),
  validFrom: z.string().datetime().optional().nullable(),
  validUntil: z.string().datetime().optional().nullable(),
  reminderDays: z.number().int().min(1).max(365).optional().nullable(),
  reminderStatus: z.string().optional().nullable(),
  documents: z.array(z.object({
    type: z.string(),
    name: z.string(),
    url: z.string(),
  })).optional().nullable(),
  notes: z.string().optional().nullable(),
})

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse("Restaurant module is only available for restaurant businesses", 403)
  }
  const { id } = await params

  const body = await req.json().catch(() => ({}))
  const parsed = updateLicenseSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  const result = await updateLicense(ctx.tenant.id, id, parsed.data)
  if (!result.success) return errorResponse(result.error, 404)

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "restaurant_license_updated",
    properties: { licenseId: id },
  }).catch(() => {})

  return json(result.data)
}
