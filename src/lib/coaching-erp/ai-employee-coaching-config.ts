// src/lib/coaching-erp/ai-employee-coaching-config.ts
//
// Phase 3 — Coaching ERP AI Edge
// Documentation helper: lists the Phase 3 coaching tool slugs + their per-role
// autonomy so future agents can verify the patches applied to
// `src/lib/ai-employee/configs.ts` in Step 3.6.
//
// The actual patches are applied directly to `configs.ts` (Step 3.6).
// This file is exported so a verification script can read the expected
// configuration without re-parsing configs.ts.
//
// See: backups/COACHING-ERP-20261008/PRD-v1.md §4.5 (Phase 3 lib files)
//      backups/COACHING-ERP-20261008/MASTER-PROMPT.md Step 3.2.7

export type AutonomyLevel = "auto" | "notify" | "approve"

export interface Phase3ToolConfig {
  slug: string
  roleAutonomy: Partial<Record<"R1" | "R2" | "R3" | "R4" | "R5" | "R6" | "R7", AutonomyLevel>>
}

// ─── PHASE3_COACHING_TOOLS ─────────────────────────────────────────────────────
// The 6 Phase 3 slugs + their autonomy per role (R1, R3, R6, R7 are the only
// roles patched in Phase 3). Also includes `coaching.book_doubt_session`
// (Phase 4 slug) — Phase 3 only declares the autonomy default; Phase 4 will
// register the handler.
export const PHASE3_COACHING_TOOLS: Phase3ToolConfig[] = [
  {
    slug: "coaching.send_otp_whatsapp",
    roleAutonomy: { R1: "auto" },
  },
  {
    slug: "coaching.verify_otp_whatsapp",
    roleAutonomy: { R1: "auto" },
  },
  {
    slug: "coaching.recommend_dpp",
    roleAutonomy: { R3: "auto", R7: "auto" },
  },
  {
    slug: "coaching.ai_analyze_performance",
    roleAutonomy: { R3: "auto", R7: "auto" },
  },
  {
    slug: "coaching.ai_answer_doubt",
    roleAutonomy: { R7: "auto" },
  },
  {
    slug: "coaching.ai_generate_paper",
    roleAutonomy: { R6: "approve", R7: "approve" },
  },
  // ─── Phase 4 slug (declared in Phase 3, handler in Phase 4) ────────────────
  {
    slug: "coaching.book_doubt_session",
    roleAutonomy: { R3: "auto", R7: "auto" },
  },
]

// ─── extendConfigsWithCoachingTools ──────────────────────────────────────────
// Documentation helper — does NOT mutate `configs.ts` at runtime. The patches
// are applied directly to `configs.ts` in Step 3.6. This function exists so
// future agents can verify the expected configuration matches what's in
// `configs.ts` by diffing against `PHASE3_COACHING_TOOLS`.
export function extendConfigsWithCoachingTools(): {
  slugs: string[]
  roleAutonomy: Record<string, Record<string, AutonomyLevel>>
} {
  const roleAutonomy: Record<string, Record<string, AutonomyLevel>> = {}
  for (const t of PHASE3_COACHING_TOOLS) {
    for (const [role, level] of Object.entries(t.roleAutonomy)) {
      roleAutonomy[role] = roleAutonomy[role] || {}
      roleAutonomy[role][t.slug] = level
    }
  }
  return {
    slugs: PHASE3_COACHING_TOOLS.map((t) => t.slug),
    roleAutonomy,
  }
}
