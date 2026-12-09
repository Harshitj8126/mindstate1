// src/app/api/v1/coaching/white-label/route.ts
//
// Phase 4 — Coaching ERP Moat + Scale
// GET   /api/v1/coaching/white-label  — get singleton
// PATCH /api/v1/coaching/white-label  — upsert. body: full or partial patch.

import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { getWhiteLabel, updateWhiteLabel } from "@/lib/coaching-erp/white-label-service"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)
  const wl = await getWhiteLabel(ctx.tenant.id)
  return json({ whiteLabel: wl })
}

export async function PATCH(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)

  const body = await req.json().catch(() => ({}))
  try {
    const wl = await updateWhiteLabel(ctx.tenant.id, {
      appName: body.appName,
      logoUrl: body.logoUrl,
      primaryColor: body.primaryColor,
      secondaryColor: body.secondaryColor,
      accentColor: body.accentColor,
      customDomain: body.customDomain,
      faviconUrl: body.faviconUrl,
      emailFromName: body.emailFromName,
      emailFromAddress: body.emailFromAddress,
      whatsappBusinessDisplayName: body.whatsappBusinessDisplayName,
      parentPortalSubdomain: body.parentPortalSubdomain,
      isActive: body.isActive,
    })
    await logEvent({
      tenantId: ctx.tenant.id,
      eventType: "coaching_white_label_updated_api",
      properties: { whiteLabelId: wl.id },
    })
    return json({ whiteLabel: wl })
  } catch (e: any) {
    return errorResponse(e.message || "Failed to update white-label", 422)
  }
}
