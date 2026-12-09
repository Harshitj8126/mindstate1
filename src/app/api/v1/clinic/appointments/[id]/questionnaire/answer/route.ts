import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse } from "@/lib/api-helpers"
import { getClinicAuth } from "@/lib/clinic/api-helpers"
import { parseAnswers } from "@/lib/clinic/pre-visit-questionnaire-service"
export const runtime = "nodejs"

const schema = z.object({ rawReply: z.string() })

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { error } = await getClinicAuth(req); if (error) return error
  const { id } = await params
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const questions = await parseAnswers(id, parsed.data.rawReply)
    return json({ questions })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to parse answers", 422)
  }
}
