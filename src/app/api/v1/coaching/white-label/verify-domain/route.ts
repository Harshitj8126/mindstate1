// src/app/api/v1/coaching/white-label/verify-domain/route.ts
//
// Phase 4 — Coaching ERP Moat + Scale
// POST /api/v1/coaching/white-label/verify-domain  — body: { customDomain }

import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { verifyDomain } from "@/lib/coaching-erp/white-label-service"

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "coaching") return errorResponse("Coaching only", 403)

  const body = await req.json().catch(() => ({}))
  if (!body.customDomain) return errorResponse("customDomain is required", 400)
  try {
    const result = await verifyDomain(ctx.tenant.id, body.customDomain)
    return json(result)
  } catch (e: any) {
    return errorResponse(e.message || "Failed to verify domain", 422)
  }
}
