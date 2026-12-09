import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { extractFromImage } from "@/lib/msme-erp/invoice-ocr-service"
export const runtime = "nodejs"

const schema = z.object({ imageUrl: z.string() })

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const ocr = await extractFromImage(ctx.tenant.id, { imageUrl: parsed.data.imageUrl })
    return json({ ocr }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to extract invoice data", 422)
  }
}
