import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { z } from "zod"
import {
  addLicense,
  listLicenses,
} from "@/lib/restaurant-erp/compliance-service"

export const runtime = "nodejs"
export const maxDuration = 15

// ─── GET /api/v1/restaurant/compliance/licenses ───────────────────────────
// List licenses with filters: ?branchId=&licenseType=&expiringBefore=
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse("Restaurant module is only available for restaurant businesses", 403)
  }

  const sp = req.nextUrl.searchParams
  const result = await listLicenses(ctx.tenant.id, {
    branchId: sp.get("branchId") || undefined,
    licenseType: sp.get("licenseType") || undefined,
    expiringBefore: sp.get("expiringBefore") ? new Date(sp.get("expiringBefore")!) : undefined,
  })
  return json(result)
}

// ─── POST /api/v1/restaurant/compliance/licenses ──────────────────────────
const addLicenseSchema = z.object({
  branchId: z.string().optional().nullable(),
  licenseType: z.string().min(1, "licenseType is required"),
  licenseNumber: z.string().min(1, "licenseNumber is required"),
  issuingAuthority: z.string().optional().nullable(),
  validFrom: z.string().datetime().optional().nullable(),
  validUntil: z.string().datetime().optional().nullable(),
  reminderDays: z.number().int().min(1).max(365).optional().nullable(),
  documents: z.array(z.object({
    type: z.string(),
    name: z.string(),
    url: z.string(),
  })).optional().nullable(),
  notes: z.string().optional().nullable(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse("Restaurant module is only available for restaurant businesses", 403)
  }

  const body = await req.json().catch(() => ({}))
  const parsed = addLicenseSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  const result = await addLicense(ctx.tenant.id, parsed.data)
  if (!result.success) return errorResponse(result.error, 400)

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "restaurant_license_created",
    properties: {
      licenseId: result.data.license.id,
      licenseType: parsed.data.licenseType,
    },
  }).catch(() => {})

  return json(result.data, 201)
}
