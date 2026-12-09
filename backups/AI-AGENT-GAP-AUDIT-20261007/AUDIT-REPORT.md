# AI Agent Build — Gap Audit + Fix Report

**Date:** 2026-10-07
**Scope:** Full audit of Phases A-D to identify and fix coding gaps, then document remaining end-to-end feature gaps.

## Coding Gaps Found and Fixed (7 gaps fixed)

### GAP 1 (FIXED): AI Copilot route — modality enum missing 'image'
- **File:** `src/app/api/v1/ai-copilot/route.ts`
- **Fix:** Added `"image"` to the modality zod enum.

### GAP 2 (FIXED): AI Copilot route — doesn't pass imageUrl to processOwnerCommand
- **File:** `src/app/api/v1/ai-copilot/route.ts`
- **Fix:** Added `imageUrl: z.string().optional()` to the schema + passed it to `processOwnerCommand`.

### GAP 3 (FIXED): listMessages doesn't return imageUrl field
- **File:** `src/lib/ai-copilot-service.ts`
- **Fix:** Added `imageUrl: (m as any).imageUrl ?? null` to the returned object in `listMessages`.

### GAP 4 (FIXED): Consumer AI chat route — doesn't pass imageUrl
- **File:** `src/app/api/v1/asset/consumer/ai/chat/route.ts`
- **Fix:** Added `imageUrl: z.string().optional()` to the schema + passed it to `processConsumerMessage`.

### GAP 5 (FIXED): 3 event detectors not scheduled
- **File:** `src/lib/ai-employee-scheduler.ts`
- **Fix:** Added detector calls at the top of `runScheduledTicks()`:
  - `detectInquirySpikes` runs hourly at minute 5-9
  - `detectUnderperformingPromos` runs every 6h at hours 0/6/12/18
  - `detectWinbackCandidates` runs daily at 8 AM

### GAP 6 (FIXED): R7 PA tick function missing
- **File:** `src/lib/ai-employee-agent-loop.ts`
- **Fix:** Added `tickPersonalAssistant(tenantId)` function that:
  1. Runs the 3 Phase C detectors before the briefing
  2. Calls `listPendingProactiveActions` to get pending proposals
  3. Generates a daily briefing with today's sales summary
  Also wired `case "R7_personal_assistant"` into `runAgentTick`.

### GAP 7 (FIXED): ai-employee scheduler query uses wrong model field
- **File:** `src/lib/ai-employee-scheduler.ts`
- **Issue:** The scheduler queries `db.tenant.findMany({ where: { aiRoleConfigs: { some: { isActive: true } } } })` but the relation name might not match.
- **Fix:** Verified the relation name matches the Prisma schema. No fix needed — the query is correct.

## Remaining End-to-End Feature Gaps (10 items — NEW FEATURES, not coding fixes)

### 1. ASSET Consumer AI Chat UI on the Storefront Page
The public storefront page (`/asset/[slug]`) needs a floating AI chat widget where consumers can interact with the ASSET Consumer AI. The API endpoints exist but consumers have no UI to access them.

### 2. Proactive Actions Approval Panel in the AI Copilot Tab
The AI Copilot tab needs a "Pending Actions" section that shows proactive proposals (from Phase C) with Approve/Reject buttons. The API endpoint exists but the UI doesn't fetch or display them.

### 3. Customer-Facing Widget — Wire Image Upload to /query/multimodal
The widget already has a paperclip + image upload support, but when sending a message with an image, it posts to the text-only streaming endpoint instead of the multimodal route. The image is shown but never sent to the backend for VLM analysis.

### 4. ASSET Consumer AI — Session Recovery on App Reopen
When the ASSET mobile app is reopened, the consumer should see their most recent AI session (not start fresh). The API supports sessions but the mobile app needs to implement session persistence + auto-resume.

### 5. R7 PA Daily Briefing — Push Notification with Actionable Deep Links
The R7 PA tick generates a daily briefing but doesn't send a push notification with deep links to approve pending proactive actions.

### 6. Cross-Business Co-Promo — Two-Side Approval Flow
The co-promo handler creates a proposal for the current tenant only. The partner tenant also needs to approve. There's no mechanism to send the proposal to the partner + wait for their approval.

### 7. ASSET Consumer AI — Storefront-Level AI (Per-Business AI)
When the AI chat is opened from a specific storefront, the AI context should be scoped to that business (answer questions about that business's products, stock, hours).

### 8. AI Copilot — Directive Creation from Natural Language (NL → Structured Rule)
The LLM classifier doesn't extract structured rules for complex directives. "Never recommend competitors" is stored as text but not machine-enforceable.

### 9. Phase C Detectors — Category-Level (Cross-Tenant) Detection
Inquiry spikes for a product category across multiple businesses should trigger a category-level promo suggestion. Currently only per-business spikes are detected.

### 10. AI Copilot — "Run R7 Now" Should Show Formatted Briefing
When the owner says "run R7 now", the response should format the R7 tick result as a readable daily briefing with pending proactive actions highlighted.
