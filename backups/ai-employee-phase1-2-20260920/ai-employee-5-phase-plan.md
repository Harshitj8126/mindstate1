# AI Employee — 5-Phase Implementation Plan

## Gap Analysis: Vision vs Existing

| Vision Requirement | Existing Status | Gap |
|---|---|---|
| 6 specialized agents (not 7 — vision has no "Owner PA") | 7 roles (R1-R7) | Realign: map R1-R6 to vision's 6 roles, R7 stays as optional |
| 4-tier authority matrix (Autonomous/Notify/Approval/Never) | 4 autonomy tiers (0-3) but different semantics | Rename + remap tiers to match vision |
| 3 behavior modes (🔵🟣🟠) | Not implemented | Add mode tags to each capability |
| Inter-agent event bus (Redis pub/sub) | Not implemented | Phase 3 |
| Shared Business Brain (Qdrant + facts) | Partially exists (vector store + DB) | Phase 3 |
| Audit trail with reasoning trace | AiActionLog exists but no reasoning | Add reasoningTrace field |
| Role-specific prompts with industry variants | Exists but basic | Phase 2: rewrite with vision's full prompts |
| No-show predictive scoring | Not implemented | Phase 4 |
| Basket analysis / co-purchase patterns | Not implemented | Phase 4 |
| Sentiment trajectory tracking | Not implemented | Phase 4 |
| Adaptive (bandit) campaign testing | Not implemented | Phase 5 |
| Expiry-aware reorder forecasting | Not implemented | Phase 4 |

---

## Phase 1: Authority Matrix + Schema Alignment
**Objective:** Align the data model with the vision's 4-tier authority matrix + 3 behavior modes + audit trail.

**Files to modify:**
- `prisma/schema.prisma` — extend AiEmployeeRoleConfig + AiActionLog + AiActionProposal
- `src/lib/ai-employee-roles.ts` — remap roles + tiers to match vision

**Acceptance criteria:**
- [ ] AiEmployeeRoleConfig has authorityTiers mapped to vision's 4 tiers
- [ ] AiActionLog has reasoningTrace field
- [ ] AiActionProposal has behaviorMode field (automated/predictive/responsive)
- [ ] 6 roles (not 7) aligned with vision's role names

## Phase 2: Role Prompts + System Prompt Integration
**Objective:** Write the 6 full role prompts from the vision into training-data.ts and wire them into the AI Employee system prompt.

**Files to modify:**
- `src/lib/training/training-data.ts` — add AI_EMPLOYEE_PROMPTS for all 6 roles
- `src/lib/ai-employee-roles.ts` — use new prompts in role definitions
- `src/lib/industry-prompts.ts` — wire AI Employee prompts into buildFullSystemPrompt

**Acceptance criteria:**
- [ ] All 6 role prompts from the vision document are in training-data.ts
- [ ] Role prompts include behavior modes (🔵🟣🟠) + authority matrix per role
- [ ] When a role is active, its prompt is appended to the chatbot system prompt
- [ ] Verified: each role's "What You Never Do" + "Authority Matrix" is in the prompt

## Phase 3: Inter-Agent Event Bus + Shared Context
**Objective:** Build the event bus so agents can signal each other.

**Files to create:**
- `src/lib/ai-employee-event-bus.ts` — pub/sub event system
- `src/lib/ai-employee-shared-context.ts` — structured facts store

**Acceptance criteria:**
- [ ] Event bus supports all 11 core event topics from vision
- [ ] Agents can subscribe to events from other agents
- [ ] Shared context layer provides real-time facts to all agents

## Phase 4: Predictive + Responsive Capabilities
**Objective:** Implement the 🟣 Predictive and 🟠 Responsive behaviors from the vision.

**Files to create:**
- `src/lib/ai-employee-predictive.ts` — no-show scoring, basket analysis, cash-flow forecast, sentiment trajectory, demand forecasting
- `src/lib/ai-employee-responsive.ts` — waitlist auto-fill, payment-failure routing, stockout alerts, complaint escalation

**Acceptance criteria:**
- [ ] No-show risk scoring algorithm implemented
- [ ] Co-purchase pattern mining for bundle suggestions
- [ ] Cash-flow forecasting with seasonality
- [ ] Sentiment trajectory tracking across visits
- [ ] Demand-based staffing suggestions
- [ ] Expiry-aware reorder forecasting

## Phase 5: Autonomous Agent Loop + Approval Workflow
**Objective:** Build the autonomous execution engine + approval workflow.

**Files to create:**
- `src/lib/ai-employee-agent-loop.ts` — the autonomous agent execution loop
- `src/lib/ai-employee-scheduler.ts` — cron-based scheduling per role
- `src/app/api/v1/ops/ai-employee/approvals/route.ts` — approval API

**Acceptance criteria:**
- [ ] Each role runs on its own schedule (Receptionist every 5 min, Accountant at 6 PM, etc.)
- [ ] Actions above the Autonomous tier queue as AiActionProposal
- [ ] Owner can approve/reject proposals from dashboard
- [ ] Every action writes reasoning trace to AiActionLog
- [ ] Cross-role coordination works (Marketing pauses on Customer Support sentiment dip)
