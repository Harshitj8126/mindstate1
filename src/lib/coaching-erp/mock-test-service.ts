// src/lib/coaching-erp/mock-test-service.ts
//
// Phase 1 — Coaching ERP Academic Core
// Mock test: create (linked to CoachExam), list, get, generate ranks.
// A mock test is a CoachExam tagged as a mock — stored in CoachMockTest with
// a 1-to-1 link back to the exam.

import { db } from "../db"
import { logEvent } from "../api-helpers"
import { createExam, generateExamRanking } from "./exam-service"

export interface CreateMockTestInput {
  batchId: string
  name: string
  subject: string
  examDate: string | Date
  totalMarks?: number
  durationMinutes?: number
  questionPaperJson: any
  answerKeyJson?: any | null
  isFullSyllabus?: boolean
  simulatedExamPattern?: string  // JEE_MAIN|NEET|CET
  createdBy?: string | null
}

export async function createMockTest(tenantId: string, input: CreateMockTestInput) {
  // Create the parent CoachExam (mock tests are a subset of exams)
  const exam = await createExam(tenantId, {
    batchId: input.batchId,
    name: input.name,
    subject: input.subject,
    examDate: input.examDate,
    totalMarks: input.totalMarks,
    durationMinutes: input.durationMinutes,
    questionPaperJson: input.questionPaperJson,
    answerKeyJson: input.answerKeyJson,
    createdBy: input.createdBy,
  })
  // Create the CoachMockTest wrapper row (1-to-1)
  const mock = await db.coachMockTest.create({
    data: {
      tenantId,
      examId: exam.id,
      isFullSyllabus: input.isFullSyllabus ?? true,
      simulatedExamPattern: input.simulatedExamPattern ?? null,
    },
  })
  await logEvent({
    tenantId,
    eventType: "coaching_mock_test_created",
    properties: { mockTestId: mock.id, examId: exam.id, name: input.name },
  })
  return { exam, mock }
}

export async function listMockTests(tenantId: string, limit = 100, offset = 0) {
  const [rows, total] = await Promise.all([
    db.coachMockTest.findMany({
      where: { tenantId },
      include: {
        exam: {
          select: {
            id: true, name: true, subject: true, examDate: true, status: true, totalMarks: true,
            batch: { select: { id: true, name: true, course: true } },
          },
        },
      },
      orderBy: { createdAt: "desc" },
      take: Math.min(limit, 500),
      skip: offset,
    }),
    db.coachMockTest.count({ where: { tenantId } }),
  ])
  return { rows, total, limit, offset }
}

export async function getMockTest(tenantId: string, id: string) {
  const mock = await db.coachMockTest.findFirst({
    where: { id, tenantId },
    include: {
      exam: {
        include: { batch: { select: { id: true, name: true, course: true } }, _count: { select: { attempts: true } } },
      },
    },
  })
  if (!mock) return null
  return mock
}

// ─── generateRanks ──────────────────────────────────────────────────────────
// Delegates to exam-service.generateExamRanking + stamps rankGeneratedAt.
export async function generateRanks(tenantId: string, mockTestId: string) {
  const mock = await db.coachMockTest.findFirst({ where: { id: mockTestId, tenantId } })
  if (!mock) throw new Error("Mock test not found")
  const result = await generateExamRanking(tenantId, mock.examId)
  await db.coachMockTest.update({ where: { id: mockTestId }, data: { rankGeneratedAt: new Date() } })
  return result
}
