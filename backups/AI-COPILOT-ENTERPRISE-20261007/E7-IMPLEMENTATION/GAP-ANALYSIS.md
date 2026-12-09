# Phase E1-E7 Gap Analysis — Self-Test Audit

**Date:** 2026-10-07
**Method:** Read-only audit of the actual source code vs. MASTER-PROMPT.md acceptance criteria
**Auditor:** agent-3b5996ea (general-purpose research agent)

---

## Summary

The audit found **20 gaps** across 7 phases: 9 critical gaps that block the user's stated vision, 6 significant gaps that degrade quality, and 5 test-quality gaps where tests don't actually exercise the feature.

---

## Critical Gaps (block the user's stated vision)

### 1. Approval workflow doesn't resume the loop (E2 + E4)
The user approves a destructive plan via `POST /api/v1/copilot/approvals/[id]/approve`, but the approve endpoint only marks the row as `"approved"` and returns. **Nothing calls `runAgentLoop` to resume S5.** The Plan→Act→Verify loop is broken at S4→S5. The frontend shows "Copilot will continue executing" toast but nothing actually executes.

### 2. Reflector is heuristic-only (E2)
Master prompt §5 Phase E2 deliverable says "S6 Reflection LLM call (evaluates result vs `successCheck`)." The implementation in `src/lib/copilot/reflector.ts` is a **static heuristic** with no LLM call. The `successCheck` predicate on tools (e.g. `response.status in ["approved","pending_review","draft"]`) is never evaluated.

### 3. `invoice.create` is broken (E3)
`src/lib/invoice-engine.ts:191` calls `db.universalInvoice.findUnique({ where: { invoiceNumber } })` but the schema's unique constraint is `@@unique([tenantId, invoiceNumber])` (compound). This throws a PrismaClientValidationError on every call. The handler is wired but the underlying service is broken.

### 4. Travel vertical is missing (E3)
Master prompt §5 Phase E3 explicitly lists `travel.create_itinerary`, `travel.create_booking`, `travel.list_customers`. **No `service:travel/*` handlers exist.** No travel tests. The `businessType` enum in the Tenant model includes "travel" but there are no tools for it.

### 5. `copilotPendingPrefill` is never consumed (E4)
The `useCopilotRealtime` hook captures the prefill payload into the Zustand store. The store holds it. But **no component reads `copilotPendingPrefill`** — grep across `src/components/` returns zero matches. The asset form never gets pre-filled. The prefill is captured then dropped.

### 6. LLM-as-judge is never invoked (E7)
`judgeTrace` is imported in `golden-scenarios.test.ts:26` but **never called**. `run-copilot-evals.ts` claims "Judges each trace with the LLM-as-judge" in its comments but the implementation only spawns the test + parses pass/fail. No judge invocation, no score in the report. The "scores ≥ 0.85 on average" acceptance criterion is unverifiable.

### 7. A/B testing harness is not implemented (E7)
Master prompt: "A/B testing harness — two system-prompt variants run across 10% of traffic each; resolution rate is tracked; the winner is auto-promoted after 7 days if Δ > 5%." **No code anywhere** implements system-prompt variants, traffic splitting, resolution-rate tracking, or auto-promotion.

### 8. Telemetry dashboard is not extended (E7)
Master prompt: "Telemetry dashboard in the existing `analytics-tab.tsx` — per-tenant success rate, time-to-completion, cost-per-task, tool-call count distribution, top failure modes." The analytics tab shows **zero Copilot metrics** — only existing customer-facing chatbot metrics (queries today, cache hit rate, etc.). The data exists in `CopilotAgentTurn` but isn't displayed.

### 9. CI integration is not implemented (E7)
Master prompt: "CI integration: `bun run test:copilot-golden` runs on every PR; a regression in any golden score (Δ > 0.1) blocks merge." **No `.github/workflows/` directory exists.** No CI pipeline runs the golden suite. No Δ-tracking (since the judge isn't called).

---

## Significant Gaps (degrade quality but don't block)

### 10. Capability edges not seeded (E1)
`db.copilotCapabilityEdge.count()` returns 0. `validatePlan()` in `planner.ts` always returns `{valid: true, missing: []}`. The S3 "validate vs graph prereqs" step is a no-op in production.

### 11. Self-learning daily job wired to wrong module (E7)
`src/lib/scheduler.ts` calls `runSelfLearningPass` from `./self-learning-service` (the KB self-learning for the customer chatbot), **NOT** from `./copilot/self-learning` (the new Phase E7 Copilot self-learning). The new module is only called by tests.

### 12. `extractDurableFacts` is dead code (E5)
`context-builder.ts:390-424` covers 5 slugs (coaching.create_batch, coaching.enroll_student, asset-promotion.create, salon.book_appointment, msme.create_product) but is **never called**. The agent-loop uses its own inline `maybeUpdateSkillMemory` (covers only 3 slugs).

### 13. "Cheaper model" for fail-open budget path (E6)
Master prompt says over-budget non-safety tenants "fail-open to a cheaper model." The implementation just sets a `budgetWarning` text in the ownerDirectives block. **No actual model switching.**

### 14. Row-highlight after navigate (E4)
Master prompt: "the frontend auto-navigates to the Asset Promote tab and the new promotion row is highlighted." Navigation works but **row highlighting is NOT implemented.**

### 15. Edit button on approval card (E4)
Master prompt: "clicking Approve executes; clicking Edit returns to the planner; clicking Cancel ends the turn." **Edit button is NOT implemented** — only Approve + Reject.

---

## Test-Quality Gaps

### 16. E4 tests scenarios 4-9 are file-content checks (E4)
`tests/copilot-frontend-bridge.test.ts` scenarios 4-9 do `fs.readFileSync` on source files + assert `content.includes("...")`. Would pass on empty shells with the right strings in comments. Not runtime tests.

### 17. E2 end-to-end tests only assert termination (E2)
"Loop terminated within ≤ 8 iterations" doesn't verify the right tool was called or the right DB row was created. Smoke tests, not behavior tests.

### 18. E7 golden #5, #6, #10 are file-content checks (E7)
- Golden #5 (restaurant-reservation): only asserts `getTool("create_reservation")` returns a tool
- Golden #6 (retail-pos): only asserts `getTool("search_products")` exists
- Golden #10 (inbox-reply): only asserts `getTool("inbox.reply")` returns the tool
None actually call the tools.

### 19. E7 golden #7 only tests invoice.list, not invoice.create (E7)
Acknowledges the `invoice-engine.ts` bug. The scenario is named "invoice-create-with-gst" but only tests listing.

### 20. E7 golden #9 only tests campaign.create, not campaign.enroll (E7)
The scenario is named "campaign-enroll-contact" but only tests `campaign.create`. Enrollment isn't tested.

---

## Phase-by-Phase Scorecard

| Phase | Implementation | Tests | Wiring | Acceptance criteria |
|---|---|---|---|---|
| E1 | ✅ Strong | ✅ Real-runtime | ⚠️ No edges seeded | 3/3 met |
| E2 | ⚠️ Reflector heuristic-only | ⚠️ Termination-only | ❌ Approval doesn't resume | 2/3 met |
| E3 | ⚠️ Travel missing, invoice broken | ⚠️ 8/15 verticals | ❌ invoice.create broken | 2/4 met |
| E4 | ⚠️ Prefill dropped, no resume | ⚠️ 6/9 file-content | ❌ Loop doesn't resume | 1/3 met |
| E5 | ✅ Strong | ✅ Real-runtime | ⚠️ extractDurableFacts dead | 2/2 met |
| E6 | ✅ Strong (browser real) | ✅ Real-runtime | ⚠️ No cheaper-model | 2/2 met |
| E7 | ❌ Judge not called, A/B+dashboard+CI missing | ⚠️ 3 file-content | ❌ Daily job wired wrong | 2/5 met |

---

## Recommended Next Actions (priority order)

1. **Wire the approval workflow to resume the loop** — approve route should call `runAgentLoop` with the approved plan
2. **Upgrade the reflector to an LLM call** (or document the heuristic-only decision)
3. **Fix `invoice-engine.ts:191`** — change `where: { invoiceNumber }` to `where: { tenantId_invoiceNumber: { tenantId, invoiceNumber } }`
4. **Implement Travel vertical handlers** — `travel.create_itinerary`, `travel.create_booking`, `travel.list_customers`
5. **Wire `copilotPendingPrefill` to a component** — pass it to the asset form so prefill actually reaches the form
6. **Invoke `judgeTrace` in `run-copilot-evals.ts`** — pass each golden trace through the LLM judge, fail if < 0.85
7. **Add the Copilot telemetry dashboard to analytics-tab.tsx**
8. **Implement the A/B testing harness**
9. **Add `.github/workflows/copilot-golden.yml`** for CI
10. **Rewire scheduler to call `copilot/self-learning.ts`**
11. **Seed capability edges** in `seed-capability-map.ts`
12. **Replace E4 test scenarios 4-9** with real-runtime tests
13. **Upgrade E7 golden #5, #6, #10** to actually call the tools
14. **Replace inline `maybeUpdateSkillMemory` with `extractDurableFacts`** from context-builder.ts
