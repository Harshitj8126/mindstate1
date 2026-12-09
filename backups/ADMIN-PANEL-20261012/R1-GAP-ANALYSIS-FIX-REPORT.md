# R1 Receptionist — Gap Analysis + Fix Report

> **Date:** 2026-10-21
> **Scope:** Gap analysis of all R1 phases (1A-6) against the PRD, fixing missed features, half-implemented features, missing closed loops, and missing permissions.

## 10 Gaps Found + Fixed

| # | Gap | PRD Reference | Fix |
|---|---|---|---|
| 1 | Language detection NOT wired into conversation-manager handleFaq → ragQuery | §4.1, §8 R1.6 | ✅ Wired `detectLanguage` + `getResponseLanguage` + `getLanguageSystemPromptSuffix` into `handleFaq`. Added `languageSuffix` param to `ragQuery` in `ai.ts` + inject it as an assistant message before the user message. |
| 2 | CSAT survey NOT scheduled after booking/order/escalation completion | §8 R1.6 | ✅ Wired `scheduleCsatSurvey` into `handleBookingConfirmation` (booking-rule.ts), `verifyCodOtpAndConfirm` (order-rule.ts), and `handleEscalationStub` (conversation-manager.ts). CSAT fires 1h after each completed flow. |
| 3 | "menu" command NOT implemented | §10 edge case #8 | ✅ Added at the top of `handleCustomerMessageInternal` — when customer sends "menu", R1 returns a capabilities list. |
| 4 | Business hours check NOT implemented | §10 edge case #6 | ✅ Added business hours check after loading chatbot — if closed, prepends a "we're closed" note to the greeting. |
| 5 | 24h WhatsApp window check NOT implemented | §10 edge case #5 | ✅ Added 24h window check — if last message was >24h ago, sends a re-engagement message instead of processing normally. |
| 6 | Conversation mutex (multi-message) NOT implemented | §10 edge case #4 | ✅ Added `conversationLocks` Map in `handleCustomerMessage` — wraps `handleCustomerMessageInternal` in a per-conversation mutex. Second message waits for the first to complete. |
| 7 | "refund" intent NOT added to intent detector + NOT routed | §10 edge case #11 | ✅ Added "refund" to `R1Intent` type + intent detector's valid intents + INTENT_SYSTEM_PROMPT. Added `handleRefundRequest` handler in conversation-manager — looks up the customer's most recent delivered order + creates a return request via `returns-refunds-service`. |
| 8 | A/B greeting variant NOT wired | §8 R1.6 | ✅ Wired `getVariant` into the greeting step — uses `greeting_style_v1` experiment to vary between formal (A) and casual (B) greeting styles. |
| 9 | Competitor handling NOT refined in out_of_scope | §10 edge case #3 | ✅ Updated `handleOutOfScope` to detect competitor keywords ("competitor", "another shop") + suggest alternatives. |
| 10 | Phase 5 changes lost (ownerPhone, config persistence) | §8 R1.5 | ✅ Re-applied: `Tenant.ownerPhone` field in schema, `updateEmployeeConfig` persists `commandTemplateOverride`/`personaOverride`/`preferredLanguage`/`isActive`, escalation-service + proactive-tick-executor + whatsapp-service all use `tenant.ownerPhone || tenant.whatsappNumber`. |

## Files Modified
- `prisma/schema.prisma` — re-added `Tenant.ownerPhone`
- `src/lib/ai.ts` — added `languageSuffix` param + injection into LLM messages
- `src/lib/r1-receptionist/conversation-manager.ts` — conversation mutex, menu command, 24h window, business hours, CSAT response check, A/B greeting, language detection in handleFaq, refund intent routing, competitor handling, CSAT after escalation
- `src/lib/r1-receptionist/booking-rule.ts` — CSAT after booking confirmation
- `src/lib/r1-receptionist/order-rule.ts` — CSAT after order confirmation
- `src/lib/r1-receptionist/types.ts` — added "refund" to R1Intent
- `src/lib/r1-receptionist/intent-detector.ts` — added "refund" to valid intents + INTENT_SYSTEM_PROMPT
- `src/lib/r1-receptionist/escalation-service.ts` — re-applied ownerPhone + CopilotLearningPair learning loop
- `src/lib/r1-receptionist/proactive-tick-executor.ts` — re-applied ownerPhone
- `src/lib/admin/ai-employee-admin-service.ts` — re-applied config persistence fix (audit gap #3)
- `src/lib/whatsapp-service.ts` — re-applied ownerPhone routing + tenant select

## Test Results
All 633 R1 assertions pass, 0 failures, 0 regressions.
