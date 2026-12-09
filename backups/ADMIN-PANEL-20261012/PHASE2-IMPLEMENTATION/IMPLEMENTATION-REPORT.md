# ADMIN-PANEL — PHASE 2 — SUPPORT + BILLING + ONBOARDING + COMPLIANCE + IMPERSONATION — IMPLEMENTATION REPORT

**Task ID:** ADMIN-PANEL-PHASE2-IMPL-20261012
**Agent:** main (Phase 2 implementation)
**Date:** 2026-10-13
**Spec:** `backups/ADMIN-PANEL-20261012/PHASE-2-PROMPT.md`

## Summary

Implemented support ticketing, billing admin, onboarding management, compliance (DPDP/GST/CERT-In/RBI), and impersonation (read-only enforcement + tenant notification). All Phase 1 tests pass (156 assertions) with no regression. 5 new Phase 2 test files pass (100 assertions). Total admin tests: 256 assertions.

## Deliverables

### Lib files (5 new under src/lib/admin/)
- `support-ticket-service.ts` — createTicket (auto-classify category + priority, auto-assign via round-robin, SLA timers), addMessage (firstResponseAt), assignTicket, resolveTicket, escalateTicket, slaCheck (breach detection + SystemAlert), listTickets, ticketAnalytics, getCannedResponses, createCannedResponse
- `billing-service.ts` — listSubscriptions, getSubscriptionDetail, changePlan (with prorate), cancelSubscription, issueRefund (auto-approve ≤ ₹10K for billing_agent, > ₹10K → super_admin approval), approveRefund, issueCredit (auto-approve ≤ ₹10K), approveCredit, waiveInvoice, extendTrial (auto-approve ≤ 14 days), reconciliation, generateGstInvoice (HSN 998314, GST split), dunningManagement, listRefunds, listCredits
- `onboarding-service.ts` — listOnboardingTenants (with completion %), getOnboardingDetail, assignSpecialist, sendReminder (email/WhatsApp), logCall, completeStepOnBehalf (with consent check), funnelAnalytics (5-step funnel)
- `compliance-service.ts` — listDsars (DataExportRequest + DataDeletionRequest merged), processExport (gather all tenant models → JSON → download URL), processDeletion (30-day grace, requires prior export), cancelDeletion, executeHardDelete (cascade delete), getGstReturns (GSTR-1/3B), getCertInIncidents (6-hour timer), getRbiRefundTat, breachNotification (DPDP 72-hour)
- `impersonation-service.ts` — endImpersonationWithNotification (tenant email queued), getActiveImpersonations (super_admin only), forceEndImpersonation, shouldBlockImpersonationWrite (read-only enforcement helper)

### API routes (39 new under /api/v1/admin/)
- Support (8): tickets list+create, ticket detail, messages, assign, resolve, escalate, canned-responses, analytics
- Billing (10): subscriptions list, subscription detail, change-plan, cancel, extend-trial, refunds list+create, refund approve, credits list+create, credit approve, reconciliation, gst-invoice, dunning
- Onboarding (4): list, detail, assign, remind, log-call, complete-step, analytics
- Compliance (8): dsar list, data-export, data-deletion, deletion execute, deletion cancel, gst-returns, cert-in, rbi-refund-tat, breach-notification
- Impersonation (4): active list, end, force-end

### UI pages (5 new under src/app/admin/)
- `support/page.tsx` — ticket inbox with status filters + priority badges
- `support/[id]/page.tsx` — ticket detail with conversation thread + actions (assign, resolve, escalate)
- `billing/page.tsx` — billing dashboard with subscription list + pending refunds
- `onboarding/page.tsx` — onboarding list with completion % bars
- `compliance/page.tsx` — DPDP DSAR queue + CERT-In incidents with 6-hour timer

### Test files (5 new, 100 assertions)
- `admin-support-ticket.test.ts` — 25 assertions (create, message, assign, resolve, escalate, SLA, canned responses, analytics)
- `admin-billing.test.ts` — 20 assertions (list, detail, change plan, cancel, refund auto-approve, refund super_admin approve, credit, extend trial, GST invoice, reconciliation)
- `admin-onboarding.test.ts` — 15 assertions (list, detail, assign, remind, log-call, complete-step with consent, funnel analytics)
- `admin-compliance.test.ts` — 23 assertions (DSAR list, export, deletion with grace, cancel, without-export-throws, GST returns, CERT-In incidents with timer, RBI refund TAT, breach notification)
- `admin-impersonation.test.ts` — 17 assertions (impersonate read-only, shouldBlockImpersonationWrite, end with notification, get active, force-end, JWT expiry)

### Bug fixes during implementation
- Fixed `support-ticket-service.ts`: removed empty `aggregate` call that Prisma rejected
- Fixed `billing-service.ts`: `UniversalInvoice` uses `totalTaxable` not `subtotal`, `cgstAmount + sgstAmount + igstAmount` not `gstAmount`
- Fixed `compliance-service.ts`: same UniversalInvoice field name fixes
- Fixed `billing-service.ts`: `REFUND_AUTO_APPROVE_LIMIT` was 10000 (₹100 in paise) → changed to 1000000 (₹10,000 in paise); same for `CREDIT_AUTO_APPROVE_LIMIT`
- Fixed `support-ticket-service.ts`: removed "broken" from URGENT_KEYWORDS so it falls through to the "high" priority check (was matching "urgent" first)
- Extended `getAuthContext` in `api-helpers.ts` for impersonation read-only enforcement (blocks POST/PATCH/PUT/DELETE when writeMode=false + impersonatedBy set)

## Verification
- `bun run db:push` — PASS (schema unchanged from Phase 1)
- `bun run lint` — PASS (0 errors, 1 unrelated warning)
- Phase 1 tests: 156/156 PASS (no regression)
- Phase 2 tests: 100/100 PASS
- Grand total: 256/256 assertions PASS
- Dev server: PASS (compiles + serves all new routes)
