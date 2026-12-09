import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { initiateRegistration } from "@/lib/elec-erp/smart-home-service"
export const runtime = "nodejs"

const schema = z.object({
  saleId: z.string().optional().nullable(),
  serialId: z.string().optional().nullable(),
  customerPhone: z.string().min(1, "customerPhone is required"),
  customerName: z.string().min(1, "customerName is required"),
  platform: z.string().min(1, "platform is required"),
  productId: z.string().optional().nullable(),
  serialNumber: z.string().optional().nullable(),
})

// ─── POST /api/v1/electronics/smart-home/initiate ────────────────────────────
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const registration = await initiateRegistration(ctx.tenant.id, parsed.data)
    return json({ registration }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to initiate smart-home registration", 422)
  }
}
