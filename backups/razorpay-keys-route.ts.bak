import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { persistManualKeys } from "@/lib/razorpay-oauth"
import { z } from "zod"

// ─── POST /api/v1/billing/razorpay/keys ──────────────────────────────────────
// Manual key entry — lets the merchant paste their Razorpay key_id + key_secret
// (from their Razorpay dashboard → Settings → API Keys).
// Used when OAuth isn't configured (dev mode or no Razorpay Partner account).
// Keys are encrypted before storage (base64 for dev, AES-256-GCM for prod).

const keysSchema = z.object({
  keyId: z.string().min(1, "Key ID is required").max(100),
  keySecret: z.string().min(1, "Key Secret is required").max(100),
  mode: z.enum(["test", "live"]).default("test"),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const body = await req.json().catch(() => ({}))
  const parsed = keysSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  const { keyId, keySecret, mode } = parsed.data

  try {
    await persistManualKeys(ctx.tenant.id, keyId, keySecret, mode)
    return json({ success: true, message: "Razorpay keys saved. Payment gateway is now active." })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to save keys", 500)
  }
}
