import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { updateTimesheet, deleteTimesheet } from "@/lib/msme-erp/timesheet-service"
export const runtime = "nodejs"

const patchSchema = z.object({
  startTime: z.coerce.date().optional(),
  endTime: z.coerce.date().optional(),
  durationMinutes: z.number().optional(),
  activityDescription: z.string().optional(),
  billable: z.boolean().optional(),
  billingRatePerHour: z.number().optional(),
})

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = patchSchema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const timesheet = await updateTimesheet(ctx.tenant.id, id, parsed.data as any)
    return json({ timesheet })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to update timesheet", 422)
  }
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    await deleteTimesheet(ctx.tenant.id, id)
    return json({ ok: true })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to delete timesheet", 422)
  }
}
