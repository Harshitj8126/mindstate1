import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { createMudraApplication } from "@/lib/msme-erp/mudra-application-service"
import { db } from "@/lib/db"
export const runtime = "nodejs"

const createSchema = z.object({
  category: z.enum(["shishu", "kishore", "tarun"]),
  amount: z.number().positive(),
  purpose: z.string().min(3),
  projectCost: z.number().positive().optional(),
  promoterContributionPct: z.number().optional(),
})

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  try {
    const applications = await db.msmeSchemeEligibility.findMany({
      where: { tenantId: ctx.tenant.id, schemeCode: { startsWith: "MUDRA_" } },
      orderBy: { createdAt: "desc" },
    })
    return json({ applications })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to list MUDRA applications", 422)
  }
}

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = createSchema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const application = await createMudraApplication(ctx.tenant.id, parsed.data as any)
    return json({ application }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to create MUDRA application", 422)
  }
}
