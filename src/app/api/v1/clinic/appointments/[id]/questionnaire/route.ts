import { NextRequest } from "next/server"
import { json, errorResponse } from "@/lib/api-helpers"
import { getClinicAuth } from "@/lib/clinic/api-helpers"
import { sendQuestionnaire, getQuestionnaireForDoctor } from "@/lib/clinic/pre-visit-questionnaire-service"
export const runtime = "nodejs"

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { error } = await getClinicAuth(req); if (error) return error
  const { id } = await params
  try {
    const result = await getQuestionnaireForDoctor(id)
    return json(result)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch questionnaire", 422)
  }
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { error } = await getClinicAuth(req); if (error) return error
  const { id } = await params
  try {
    const result = await sendQuestionnaire(id)
    return json(result, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to send questionnaire", 422)
  }
}
