// pre-visit-questionnaire-service.ts — Z.AI LLM-generated screening questions.
//
// Clinic Appointment Booking Module.
//
// When a patient books with a stated complaint ("I have fever since 2 days"),
// we use the Z.AI LLM to generate 3-5 brief screening questions in Hindi/Hinglish.
// The questions are sent via WhatsApp after booking. Patient replies with
// free-text answers. Doctor sees the answers before the consult starts.

import { db } from "../db"
import ZAI from "z-ai-web-dev-sdk"

/**
 * Generate 3-5 brief screening questions based on the patient's stated complaint.
 * LLM prompt is conservative (no medical advice — just screening questions a
 * triage nurse would ask).
 *
 * @param complaint  free-text complaint, e.g. "fever since 2 days"
 * @param language   "en" | "hi" | "hinglish" (default)
 */
export async function generateQuestionnaire(
  complaint: string,
  language: string = "hinglish",
): Promise<string[]> {
  if (!complaint || complaint.trim().length < 3) {
    return []
  }

  const langPrompt = language === "hi"
    ? "Hindi (Devanagari)"
    : language === "en"
      ? "English"
      : "Hinglish (Hindi mixed with English, as Indian clinic staff + patients naturally speak)"

  const prompt = `Generate 3-5 brief screening questions for an Indian outpatient clinic based on this patient complaint:
"${complaint}"

Rules:
- Write in ${langPrompt}.
- Each question under 100 characters.
- Ask about: duration, severity, associated symptoms, current medication, allergies.
- Do NOT give medical advice — just ask.
- Return ONLY a JSON array of strings. No markdown, no explanation.

Example for "fever since 2 days":
["How high is the fever (°F)?", "Any chills or shivering?", "Any body pain or headache?", "Are you taking any current medication?", "Any known allergies?"]`

  try {
    const zai = await ZAI.create()
    const completion = await zai.chat.completions.create({
      messages: [{ role: "user", content: prompt }],
      temperature: 0.3,
    })
    const text = completion.choices[0]?.message?.content || "[]"
    // Extract the JSON array.
    const jsonStart = text.indexOf("[")
    const jsonEnd = text.lastIndexOf("]")
    if (jsonStart === -1 || jsonEnd === -1) return []
    const questions = JSON.parse(text.slice(jsonStart, jsonEnd + 1))
    if (!Array.isArray(questions)) return []
    return questions.filter((q) => typeof q === "string" && q.length > 0).slice(0, 5)
  } catch (err: any) {
    console.error("[pre-visit-questionnaire] LLM failed:", err?.message)
    return []
  }
}

/**
 * After booking, send the questionnaire via WhatsApp.
 * Stores questions in ClinicAppointment.preVisitQuestionnaireJson.
 */
export async function sendQuestionnaire(appointmentId: string): Promise<{ sent: boolean; questions: string[] }> {
  const appointment = await db.clinicAppointment.findUnique({
    where: { id: appointmentId },
    select: { id: true, complaint: true, patientPhone: true },
  })
  if (!appointment) throw new Error(`Appointment ${appointmentId} not found`)
  if (!appointment.complaint) return { sent: false, questions: [] }

  const questions = await generateQuestionnaire(appointment.complaint)
  if (questions.length === 0) return { sent: false, questions: [] }

  // Store on the appointment.
  await db.clinicAppointment.update({
    where: { id: appointmentId },
    data: {
      preVisitQuestionnaireJson: JSON.stringify(questions.map((q) => ({ question: q, answer: null }))),
      questionnaireSentAt: new Date(),
    },
  })

  // Send via WhatsApp (stub in dev).
  const message = `Pre-visit questions for your appointment:\n\n${questions.map((q, i) => `${i + 1}. ${q}`).join("\n")}\n\nPlease reply with answers (one line each).`
  console.log(`[pre-visit-questionnaire] WhatsApp → ${appointment.patientPhone}: ${message}`)

  return { sent: true, questions }
}

/**
 * Parse patient's free-text answers.
 * Saves answers back to preVisitQuestionnaireJson. Doctor sees answers before consult.
 *
 * Heuristic parser: split the reply on newlines, take the first N non-empty lines,
 * pair them with the questions in order. If the patient gave fewer lines than
 * questions, leave the unanswered ones as null.
 */
export async function parseAnswers(
  appointmentId: string,
  rawReply: string,
): Promise<Array<{ question: string; answer: string | null }>> {
  const appointment = await db.clinicAppointment.findUnique({
    where: { id: appointmentId },
    select: { id: true, preVisitQuestionnaireJson: true },
  })
  if (!appointment) throw new Error(`Appointment ${appointmentId} not found`)
  if (!appointment.preVisitQuestionnaireJson) {
    throw new Error("No questionnaire was sent for this appointment")
  }

  const questions: Array<{ question: string; answer: string | null }> = JSON.parse(appointment.preVisitQuestionnaireJson)
  const lines = rawReply.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)

  for (let i = 0; i < questions.length; i++) {
    questions[i].answer = lines[i] || null
  }

  await db.clinicAppointment.update({
    where: { id: appointmentId },
    data: {
      preVisitQuestionnaireJson: JSON.stringify(questions),
      questionnaireAnsweredAt: new Date(),
    },
  })

  return questions
}

/**
 * Doctor-side: get questionnaire summary for an appointment.
 */
export async function getQuestionnaireForDoctor(
  appointmentId: string,
): Promise<{ complaint: string; questions: Array<{ question: string; answer: string | null }> }> {
  const appointment = await db.clinicAppointment.findUnique({
    where: { id: appointmentId },
    select: { complaint: true, preVisitQuestionnaireJson: true },
  })
  if (!appointment) throw new Error(`Appointment ${appointmentId} not found`)
  let questions: Array<{ question: string; answer: string | null }> = []
  if (appointment.preVisitQuestionnaireJson) {
    questions = JSON.parse(appointment.preVisitQuestionnaireJson)
  }
  return { complaint: appointment.complaint || "", questions }
}
