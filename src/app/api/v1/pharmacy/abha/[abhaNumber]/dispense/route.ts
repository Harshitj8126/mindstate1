import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { pushDispenseRecord } from "@/lib/pharmacy-erp/abdm-service"
export const runtime = "nodejs"

const schema = z.object({
  drugName: z.string(),
  genericName: z.string().optional(),
  strength: z.string().optional(),
  quantity: z.number().int().positive(),
  unit: z.string().optional(),
  batchNumber: z.string().optional(),
  expiryDate: z.string().optional(),
  dispenseDate: z.string().optional(),
  pharmacistName: z.string().optional(),
  pharmacistRegNumber: z.string().optional(),
  prescriptionId: z.string().optional(),
  notes: z.string().optional(),
})

export async function POST(req: NextRequest, { params }: { params: Promise<{ abhaNumber: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { abhaNumber } = await params
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const result = await pushDispenseRecord(abhaNumber, parsed.data)
    return json(result, result.success ? 200 : 422)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to push dispense record", 422)
  }
}
