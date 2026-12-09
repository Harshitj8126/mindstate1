import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse } from "@/lib/api-helpers"
import { db } from "@/lib/db"
import { getClinicAuth } from "@/lib/clinic/api-helpers"
export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const { error, ctx } = await getClinicAuth(req); if (error) return error
  const holidays = await db.clinicHolidayCalendar.findMany({
    where: { tenantId: ctx!.tenant.id },
    orderBy: { holidayDate: "asc" },
  })
  return json({ holidays })
}

const schema = z.object({
  holidayDate: z.string(),
  name: z.string(),
  isRecurring: z.boolean().default(false),
  appliesToStates: z.string().optional(),
  autoBlockAll: z.boolean().default(true),
})

export async function POST(req: NextRequest) {
  const { error, ctx } = await getClinicAuth(req); if (error) return error
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const holiday = await db.clinicHolidayCalendar.create({
      data: {
        tenantId: ctx!.tenant.id,
        holidayDate: new Date(parsed.data.holidayDate + "T00:00:00"),
        name: parsed.data.name,
        isRecurring: parsed.data.isRecurring,
        appliesToStates: parsed.data.appliesToStates,
        autoBlockAll: parsed.data.autoBlockAll,
      },
    })
    return json({ holiday }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to add holiday", 422)
  }
}
