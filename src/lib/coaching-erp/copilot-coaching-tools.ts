// src/lib/coaching-erp/copilot-coaching-tools.ts
//
// Phase 3 — Coaching ERP AI Edge
// Registers the 6 new Phase 3 `coaching.*` Copilot tools in the CopilotTool
// table (idempotent — slugs are @unique) + exports a handler map that
// Phase-3-aware Copilot runners can dispatch to.
//
// NOTE: This file does NOT wire handlers into `src/lib/copilot/tool-handlers.ts`.
// That refactor is out of Phase 3 scope. We only export the map + a register
// helper that future agents can call from their own dispatcher.
//
// See: backups/COACHING-ERP-20261008/PRD-v1.md §4.5 (Phase 3 lib files)
//      backups/COACHING-ERP-20261008/MASTER-PROMPT.md Step 3.2.6

import { db } from "../db"
import * as aiPaperService from "./ai-paper-service"
import * as aiAnalysisService from "./ai-analysis-service"
import * as aiDoubtService from "./ai-doubt-service"
import * as parentOtpService from "./parent-otp-service"

// ─── Phase 3 tool slugs ────────────────────────────────────────────────────────
export const PHASE3_COACHING_TOOL_SLUGS = [
  "coaching.ai_generate_paper",
  "coaching.ai_analyze_performance",
  "coaching.ai_answer_doubt",
  "coaching.send_otp_whatsapp",
  "coaching.verify_otp_whatsapp",
  "coaching.recommend_dpp",
] as const

// ─── coachingToolHandlers ─────────────────────────────────────────────────────
// Map: tool slug → handler(tenantId, args) → result.
//
// Phase 4 will register `coaching.book_doubt_session` here too. For Phase 3,
// only the 6 slugs above are wired.
export const coachingToolHandlers: Record<string, (tenantId: string, args: any) => Promise<any>> = {
  "coaching.ai_generate_paper": (tenantId, args) => aiPaperService.generateExamPaper(tenantId, args),
  "coaching.ai_analyze_performance": (tenantId, args) => {
    if (args.examId) {
      return aiAnalysisService.generatePerExamAnalysis(tenantId, { studentId: args.studentId, examId: args.examId })
    }
    return aiAnalysisService.generateWeeklyAnalysis(tenantId, { studentId: args.studentId, weekStart: args.weekStart })
  },
  "coaching.ai_answer_doubt": (tenantId, args) => aiDoubtService.generateAiAnswer(tenantId, args.doubtId),
  "coaching.send_otp_whatsapp": (tenantId, args) => parentOtpService.sendOtp(tenantId, args.parentPhone),
  "coaching.verify_otp_whatsapp": (tenantId, args) => parentOtpService.verifyOtp(tenantId, args.parentPhone, args.otpCode),
  "coaching.recommend_dpp": (tenantId, args) => aiAnalysisService.recommendDpps(tenantId, args.analysisId),
}

// ─── registerCoachingTools ────────────────────────────────────────────────────
// Idempotent: ensures each Phase 3 CopilotTool row exists. The actual seed
// script (`prisma/seed-coaching-tools-phase3.ts`) is the canonical source —
// this function is a belt-and-suspenders safety net that app startup can call.
export async function registerCoachingTools(): Promise<{ registered: number; created: number }> {
  let created = 0
  for (const slug of PHASE3_COACHING_TOOL_SLUGS) {
    const existing = await db.copilotTool.findUnique({ where: { slug } })
    if (!existing) {
      // Defer to the seed script for full schema details — here we just create
      // a minimal row so the handler dispatcher can find it.
      await db.copilotTool.create({
        data: {
          slug,
          name: slug.split(".").pop() || slug,
          description: `Phase 3 coaching tool: ${slug}`,
          handlerRef: `service:coaching-erp/${slug.replace("coaching.", "").replace("_", "-")}`,
          method: "service",
          destructive: false,
          requiresConfirmation: slug === "coaching.ai_generate_paper",
          enabled: true,
          vertical: "Coaching",
        },
      })
      created++
    }
  }
  console.log(`[copilot-coaching-tools] Phase 3 tools registered (${created} new)`)
  return { registered: PHASE3_COACHING_TOOL_SLUGS.length, created }
}

// ─── dispatchCoachingTool ─────────────────────────────────────────────────────
// Single entry point for a Copilot runner to call a Phase 3 coaching tool.
// Throws if the slug is not registered in the handler map.
export async function dispatchCoachingTool(slug: string, tenantId: string, args: any): Promise<any> {
  const handler = coachingToolHandlers[slug]
  if (!handler) {
    throw new Error(`Unknown coaching tool: ${slug}`)
  }
  return handler(tenantId, args)
}
