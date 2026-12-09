import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { linkAbha } from "@/lib/pharmacy-erp/abdm-service"
export const runtime = "nodejs"

const schema = z.object({
  customerId: z.string(),
  abhaNumber: z.string(),
  abhaAddress: z.string().optional(),
  name: z.string().optional(),
  dateOfBirth: z.string().optional(),
  gender: z.string().optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const link = await linkAbha(ctx.tenant.id, {
      customerId: parsed.data.customerId,
      abhaNumber: parsed.data.abhaNumber,
      abhaAddress: parsed.data.abhaAddress,
      name: parsed.data.name,
      dateOfBirth: parsed.data.dateOfBirth ? new Date(parsed.data.dateOfBirth) : undefined,
      gender: parsed.data.gender,
    })
    return json({ link }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to link ABHA", 422)
  }
}
