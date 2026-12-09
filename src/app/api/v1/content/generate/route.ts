import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { generateContent, type ContentType } from "@/lib/proactive-ai"
import { z } from "zod"

// ─── POST /api/v1/content/generate ──────────────────────────────────────────
// Body:
// {
//   contentType: "daily_special" | "festival_greeting" | "birthday" | "promo",
//   payload?: { itemName, price, festivalName, customerName, ... },  // depends on type
//   preferredLanguage?: "en" | "hi" | "hinglish"
// }
const schema = z.object({
  contentType: z.enum(["daily_special", "festival_greeting", "birthday", "promo"]),
  payload: z.record(z.string(), z.any()).optional(),
  preferredLanguage: z.string().optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const body = await req.json().catch(() => ({}))
  const parsed = schema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  try {
    const result = await generateContent({
      tenantId: ctx.tenant.id,
      businessName: ctx.tenant.name,
      businessType: ctx.tenant.businessType,
      city: ctx.tenant.city,
      contentType: parsed.data.contentType as ContentType,
      payload: parsed.data.payload || {},
      preferredLanguage: parsed.data.preferredLanguage,
    })
    return json({ content: result }, 201)
  } catch (e: any) {
    return errorResponse(e?.message || "Failed to generate content", 500)
  }
}
