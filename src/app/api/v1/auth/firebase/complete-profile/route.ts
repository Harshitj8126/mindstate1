import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { completeBusinessProfile, type FirebaseBusinessSetup } from "@/lib/firebase-auth-service"
import { z } from "zod"

export const runtime = "nodejs"

const completeProfileSchema = z.object({
  businessName: z.string().min(2, "Business name must be at least 2 characters"),
  businessType: z.string().min(1, "Please select your business type"),
  customSector: z.string().optional(), // when businessType === "other"
  city: z.string().optional(),
  whatsappNumber: z.string().optional(),
  planTier: z.string().min(1, "Please select a plan"),
})

// POST /api/v1/auth/firebase/complete-profile
//
// Step 2 of the 2-step auth flow — completes the business profile for a
// newly-signed-up tenant. The user has already authenticated via Firebase
// (Google / Apple / phone) in Step 1, which created a placeholder Tenant
// with profileComplete=false. This route flips profileComplete to true,
// starts the 14-day trial, seeds the chatbot + default scheduled jobs.
//
// Owner-only (uses getAuthContext — the JWT cookie must be set, which means
// the user has already completed Step 1 via /api/v1/auth/firebase or
// /api/v1/auth/firebase/refresh). The same route is used by the
// email/password signup flow when businessName is NOT provided at signup
// time — see /api/v1/auth/signup for the 2-step branch.
//
// Body:
//   { businessName, businessType, customSector?, city?, whatsappNumber?, planTier }
//
// Returns:
//   { success, tenant, user, needsBusinessSetup: false }
export async function POST(req: NextRequest) {
  try {
    const ctx = await getAuthContext(req)
    if (!ctx) return errorResponse("Not authenticated", 401)
    if (ctx.user.role !== "owner") return errorResponse("Only the workspace owner can complete the business profile", 403)

    const body = await req.json()
    const parsed = completeProfileSchema.safeParse(body)
    if (!parsed.success) {
      return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
    }
    const { businessName, businessType, customSector, city, whatsappNumber, planTier } = parsed.data

    if (businessType === "other" && !customSector?.trim()) {
      return errorResponse("Please tell us your business sector / industry (e.g. 'Fitness Centre', 'Tuition Class').", 422)
    }

    const businessSetup: FirebaseBusinessSetup = {
      businessName,
      businessType,
      customSector: businessType === "other" ? customSector?.trim() : undefined,
      city: city?.trim() || undefined,
      whatsappNumber: whatsappNumber?.trim() || undefined,
      planTier,
    }

    const result = await completeBusinessProfile(ctx.tenant.id, businessSetup)
    if (!result.success || !result.tenant) {
      return errorResponse(result.error || "Failed to complete business profile", 400)
    }

    return json({
      success: true,
      tenant: result.tenant,
      user: result.user ? {
        id: result.user.id,
        email: result.user.email,
        name: result.user.name,
        role: result.user.role,
      } : null,
      needsBusinessSetup: false,
    })
  } catch (err: any) {
    console.error("[firebase/complete-profile] error:", err)
    return errorResponse(err.message || "Failed to complete business profile", 500)
  }
}
