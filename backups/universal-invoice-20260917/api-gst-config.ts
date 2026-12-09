import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getGstConfig, listBusinessTypes, validateGstin } from "@/lib/gst-config"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/gst-config — get current tenant's GST config + business-type-specific rules
// GET /api/v1/gst-config?businessType=restaurant — get config for any business type
// GET /api/v1/gst-config?action=list-types — list all supported business types
// PATCH /api/v1/gst-config — update tenant's GSTIN + state + gstScheme

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const action = req.nextUrl.searchParams.get("action")
  if (action === "list-types") {
    return json({ businessTypes: listBusinessTypes() })
  }

  const businessType = req.nextUrl.searchParams.get("businessType") || ctx.tenant.businessType
  const config = getGstConfig(businessType)

  // Fetch tenant GST details
  const tenant = await db.tenant.findUnique({
    where: { id: ctx.tenant.id },
    select: { gstin: true, legalName: true, pan: true, state: true, city: true, gstScheme: true, gstConfigJson: true },
  })

  return json({
    config,
    tenant: {
      gstin: tenant?.gstin || null,
      legalName: tenant?.legalName || null,
      pan: tenant?.pan || null,
      state: tenant?.state || tenant?.city || null,
      gstScheme: tenant?.gstScheme || "regular",
      gstConfigJson: tenant?.gstConfigJson ? JSON.parse(tenant.gstConfigJson) : null,
    },
  })
}

const updateSchema = z.object({
  gstin: z.string().optional(),
  legalName: z.string().optional(),
  pan: z.string().optional(),
  state: z.string().optional(),
  gstScheme: z.enum(["regular", "composition", "exempt"]).optional(),
  gstConfigJson: z.any().optional(),
})

// PATCH /api/v1/gst-config — update tenant GST details
export async function PATCH(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const body = await req.json().catch(() => ({}))
  const parsed = updateSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message, 422)

  // Validate GSTIN if provided
  if (parsed.data.gstin) {
    const stateCode = validateGstin(parsed.data.gstin)
    if (!stateCode) return errorResponse("Invalid GSTIN format (must be 15 chars: 2 digits + 5 letters + 4 digits + 1 letter + 1 alphanumeric + Z + 1 alphanumeric)", 422)
  }

  const data: any = {}
  if (parsed.data.gstin !== undefined) data.gstin = parsed.data.gstin
  if (parsed.data.legalName !== undefined) data.legalName = parsed.data.legalName
  if (parsed.data.pan !== undefined) data.pan = parsed.data.pan
  if (parsed.data.state !== undefined) data.state = parsed.data.state
  if (parsed.data.gstScheme !== undefined) data.gstScheme = parsed.data.gstScheme
  if (parsed.data.gstConfigJson !== undefined) data.gstConfigJson = JSON.stringify(parsed.data.gstConfigJson)

  const updated = await db.tenant.update({
    where: { id: ctx.tenant.id },
    data,
    select: { id: true, name: true, gstin: true, legalName: true, pan: true, state: true, gstScheme: true, gstConfigJson: true },
  })

  return json({ tenant: updated })
}
