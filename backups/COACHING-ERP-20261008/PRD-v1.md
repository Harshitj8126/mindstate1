# COACHING-ERP-PRD-2026 (v1 — Academic Core + Operations + AI Edge + Multi-Branch)

> **Product Requirements Document for the MindStack AI Coaching Institute vertical.**
> **Status:** Draft v1 — supersedes the partial `coaching` slot described in RESEARCH-20261008 and existing codebase.
> **Scope:** Turn the existing PARTIAL coaching slot (4 Prisma models — `CoachingBatch` / `CoachingStudent` / `CoachingFeeRecord` / `CoachingAttendance` (orphaned), 7 API routes, 0 dedicated lib files, `COACHING_CONFIG` proactive config with 4 triggers, 1,549-line `coaching-tab.tsx`) into a **deep, industry-grade Coaching Institute ERP** — covering admission CRM, batch mgmt with capacity + waitlist, timetable with clash-detection, attendance with parent auto-notify, fee structure with scholarships + refunds + GST, exam + test series + DPP + mock tests, report cards + performance analytics + leaderboard, video streaming library, live virtual classroom, faculty mgmt + payroll + leave, parent app/portal with OTP login, multi-branch with per-branch P&L, AI exam paper generation, AI doubt-solving chat, AI WhatsApp fee reminders, AI performance insights, AI timetable substitution, white-label branding, branch royalty accounting, per-action ROI tracking for coaching AI Employees.
> **Reuse statement:** All existing kirana stack (`UniversalInvoice`, `UniversalInvoiceItem`, `UniversalInvoiceTax`, `UniversalPayment`, `StockMovement`, `Supplier`, `Bill`, `Expense`, `BankAccount`, `JournalEntry`, `ChartOfAccounts`, `FinancialPeriod`, `PurchaseOrder`, `GoodsReceivedNote`, `PurchaseReturn`, `CustomerLedgerEntry`, `Contact`, `PosConnection`, `AssetPromotion`, `AssetListing`) + kirana lib files (`kirana-gst`, `kirana-accounting`, `kirana-bank`, `kirana-supplier`, `kirana-bills`, `kirana-reports`, `kirana-purchase-orders`, `kirana-purchase-returns`, `kirana-customer-ledger`, `kirana-festivals`, `kirana-demand-forecast`, `kirana-bill-vision`, `kirana-audit-log`, `kirana-voice-input`, `kirana-invoice`, `kirana-inventory`, `kirana-barcode`, `kirana-promotions`, `kirana-ondc`, `gst-config`, `kirana-gst-report`, `kirana-image-preprocessor`, `ocr-service`, `kirana-ai-tools`, `kirana-ai-ordering`) + AI Employee infrastructure (`src/lib/ai-employee/configs.ts` (R1–R7), `employee-loop.ts`, `learning-loop.ts`, `supervisor.ts`, `triggers.ts`, `vertical-dispatchers.ts`) + Copilot tool catalogue (86+ tools via `CopilotTool` Prisma table + `tool-catalogue.ts`) + WhatsApp channels (`whatsapp-service.ts`, `whatsapp-business-service.ts`, `whatsapp-templates.ts`, `whatsapp-channel-adapter.ts`, `whatsapp-commerce.ts`, `whatsapp-flows.ts`, `whatsapp-media.ts`, `whatsapp-multimodal.ts`) + Razorpay (`razorpay-service.ts`, `razorpay-oauth.ts`) + `UniversalInvoice` + `UniversalPayment` + `KnowledgeDocument` / `DocumentChunk` RAG infrastructure + `AssetPromotion` broadcast system + `AiActionProposal` / `AiActionLog` audit trail + `CopilotTenantBudget` for AI metering + `AiEmployeeRoleConfig` per-tenant overrides + `ReminderDispatch` outbound reminder log + `Broadcast` / `BroadcastRecipient` channel log + `InsightReport` daily/weekly insights.
> **New model prefix:** `Coach*` (e.g. `CoachExam`, `CoachTestSeries`, `CoachDpp`, `CoachMockTest`, `CoachQuestion`, `CoachAttempt`, `CoachReportCard`, `CoachPerformanceAnalytics`, `CoachLeaderboard`, `CoachScholarship`, `CoachFaculty`, `CoachPayroll`, `CoachLeaveRequest`, `CoachSubstitution`, `CoachAdmission`, `CoachLead`, `CoachTimetable`, `CoachTimetableSlot`, `CoachBranch`, `CoachBranchUser`, `CoachRoyalty`, `CoachVideo`, `CoachVideoView`, `CoachLiveClass`, `CoachWhiteLabelSetting`, `CoachParentOtp`, `CoachDoubt`, `CoachAiPaper`, `CoachAiAnalysis`, `CoachAiTimetableSubstitution`). The existing `Coaching*` models (Batch / Student / FeeRecord / Attendance) remain unchanged — the `Coach*` prefix marks the new ERP models so they do not collide with the existing four `Coaching*` models and so they are easy to identify as the Phase 1-4 deliverable.
> **New lib folder:** `src/lib/coaching-erp/`
> **New API routes:** extend `/api/v1/coaching/` (do NOT duplicate existing `/batches`, `/students`, `/fees`, `/dashboard` routes). New sub-paths only — e.g. `/api/v1/coaching/exams`, `/api/v1/coaching/test-series`, `/api/v1/coaching/dpps`, `/api/v1/coaching/mock-tests`, `/api/v1/coaching/attendance`, `/api/v1/coaching/questions`, `/api/v1/coaching/attempts`, `/api/v1/coaching/report-cards`, `/api/v1/coaching/performance`, `/api/v1/coaching/leaderboard`, `/api/v1/coaching/scholarships`, `/api/v1/coaching/faculties`, `/api/v1/coaching/payroll`, `/api/v1/coaching/leaves`, `/api/v1/coaching/substitutions`, `/api/v1/coaching/admissions`, `/api/v1/coaching/leads`, `/api/v1/coaching/timetables`, `/api/v1/coaching/branches`, `/api/v1/coaching/royalties`, `/api/v1/coaching/videos`, `/api/v1/coaching/live-classes`, `/api/v1/coaching/white-label`, `/api/v1/coaching/parent-otp`, `/api/v1/coaching/doubts`, `/api/v1/coaching/ai-papers`, `/api/v1/coaching/ai-analysis`, `/api/v1/coaching/ai-timetable-substitution`.
> **New dashboard tab files:** under `src/components/dashboard/tabs/coach-*.tsx` only when a sub-tab exceeds ~400 LOC; otherwise inline into existing `coaching-tab.tsx`. Estimated new sub-tab files: `coach-academic-tab.tsx` (exams + test series + DPP + mock tests), `coach-performance-tab.tsx` (report cards + analytics + leaderboard + scholarship), `coach-attendance-tab.tsx` (attendance + parent notify), `coach-faculty-tab.tsx` (faculty + payroll + leave), `coach-admission-tab.tsx` (CRM + leads + admission), `coach-timetable-tab.tsx` (timetable + clash detection), `coach-branch-tab.tsx` (multi-branch + royalty), `coach-video-tab.tsx` (video library + live class), `coach-parent-portal-tab.tsx` (parent OTP + portal), `coach-ai-tab.tsx` (AI paper gen + doubt chat + analysis + substitution), `coach-white-label-tab.tsx` (white-label branding), `coach-roi-tab.tsx` (per-action ROI dashboard widget).
> **Estimated total LOC:** ~18,000 across 4 phases (Phase 1: ~5,000; Phase 2: ~5,500; Phase 3: ~5,500; Phase 4: ~2,000).
> **Estimated effort:** 16-22 weeks (4 sequential phases).

---

## 1. Vision + Problem Statement

India's coaching industry is **~USD 5-7 B in 2025** growing at **~15% CAGR** through 2030 (Classplus unicorn valuation, Teachmint Series B, IMARC, Ken Research). It comprises:

- **Test-prep coaching** (JEE Main + Advanced, NEET, CET, CLAT, CA, UPSC, GATE, CAT) — ~$3.5 B of the market, dominated by Allen, Aakash, FITJEE, Resonance, motion, Vibrant Academy, Vidya Mandir, Rao IIT, Narayana, Sri Chaitanya, Career Point, Bansal Classes.
- **K-12 tutoring** (Class 6-12 CBSE/ICSE/State Board) — ~$1.5 B, dominated by local tuition teachers and small academies.
- **Hobby/skill coaching** (music, dance, art, coding, abacus, Vedic math, public speaking, robotics) — ~$0.5 B, fragmented across single-teacher academies.
- **Competitive exam coaching** (banking PO, SSC, railways, defense, police, state PSCs) — ~$1 B, dominated by local + Adda247, Testbook online.

**Market structure:** India has ~**85,000 coaching institutes** of all sizes (inc42 estimate), of which:
- **Top 1,000** (Allen, Aakash, FITJEE, Sri Chaitanya, Narayana etc.) have their own custom-built ERP.
- **Mid-market ~5,000** (10-50 branches each) use a mix of Classplus, Teachmint, Proctur, EISdigital, NextOS, IgniterApp, InstiCloud, Bitotechnologies, Vacademy, Smart Classes, Classities, VheTM, Educase, ZenoxERP — ₹30K-50K/year flat.
- **Long-tail ~80,000** (1-3 branches each) use **paper + Excel + a WhatsApp group** — the addressable MindStack market.

**The problem (90% of long-tail coaching institutes):**

1. **Admission funnel leakage** — walk-in enquiries written in a register, no followup tracking, no conversion %, no source attribution (Google form vs walk-in vs referral vs WhatsApp). Industry-standard conversion: 8-15% of enquiries → enrolment; unorganised coaching loses 30-40% to "no followup".
2. **Batch capacity chaos** — owner says "batch is full" based on memory; new admission discovers no seat 2 days later; no waitlist → no auto-fill on drop-out; no transfer between batches; no promotion to next academic year.
3. **Attendance without parent notification** — teacher marks attendance in a register; parent never knows if child skipped; discovered 30 days later when fees due; no 3-day/5-day/7-day escalation chain.
4. **Fee leakage + scholarship tracking lost** — owner offers "50% scholarship for toppers"; but no central record → duplicate scholarships given; no refund tracking; no late-fee auto-levy; no GST invoice (unlike MSMEs, coaching fee is GST-exempt up to ₹7.5L turnover per service but tuition fee is taxable above that threshold — and exam/material fee is always 18% GST).
5. **Manual exam paper creation** — teacher spends 3-4 hours composing a 90-question paper from textbooks + past papers; question bank not centralised; no topic-wise marking; no auto-grading for MCQ; no negative-marking config; no percentile calculation; no rank generation.
6. **No test-series analytics** — students take 30 mock tests in a year; no subject-wise trend; no weak topic detection; no remedial recommendation; parents see only "rank 12" not "your child is weak in Calculus — needs DPP #14".
7. **No DPP (Daily Practice Problem) tracking** — teacher hands out DPP sheet → student solves on paper → never collected/graded → no analytics on which DPPs were attempted by which students.
8. **No parent communication channel beyond WhatsApp groups** — ad-hoc WhatsApp groups; teacher's personal number spammed at 11 PM; no broadcast with templates; no read receipts; no audit trail.
9. **No faculty payroll** — faculty paid per-class / per-month / per-batch; no ledger; no leave tracking; no PF/ESI for small institutes; manual Excel + cash; disputes on payout amount at month-end.
10. **No multi-branch P&L** — owner opens a second branch in another city; cannot see which branch is profitable; no consolidated dashboard; no inter-branch faculty sharing; no per-branch fee collection.
11. **No video library** — student misses a class → no recording; exam revision → no recorded lectures; no chapter-wise tagging; no view-tracking; no restricted access (batch-wise).
12. **No live class** — pandemic wave → no online class infrastructure; teachers use Zoom free tier (40 min cut); no attendance auto-capture; no recording auto-stored.
13. **No doubt-solving at 11 PM** — student stuck on a question at night; WhatsApps teacher; teacher replies next morning; momentum lost; Toppr Answr / Schoolites solved this for online players — but offline coaching has no answer.
14. **No leaderboard to drive engagement** — gamification; weekly leaderboard; class rank; batch rank; percentile; top-3 spotlight; parent pride → renewal — Vedantu/Cuemath/Unacademy consumer pattern; rare on institute side.
15. **No scholarship tracking** — scholarships given ad-hoc; no eligibility rule (e.g. "above 90% in last mock"); no renewal condition (e.g. "must maintain rank < 50"); no expiry; leads to revenue leak + disputes.
16. **No GST for fee invoices** — coaching fee is GST-exempt up to ₹7.5 L (per service per FY) under the GST exemption notification for pre-school education + coaching for exams conducted by CBSE/ICSE/State Board/Statutory Authority — but exam fee + material fee + hostel fee are NOT exempt (18% GST); unorganised coaching either doesn't invoice at all (cash) or invoices everything as "tuition" (wrong, attracting notice).
17. **No refund handling** — student drops mid-term; parent demands refund; no policy; manual negotiation; no credit note generation; no auto-adjustment of scholarship reversed; no GST reversal.
18. **No timetable clash detection** — same teacher double-booked across batches; same room double-booked across classes; manual calendar; conflicts discovered at class start.

**What no competitor offers** (MindStack's edge):
- **AI Employees R1-R7** wired for coaching industry — Receptionist (R1) handles 24x7 admission WhatsApp enquiries + parent OTP; Salesperson (R2) handles fee reminder personalization + Razorpay link generation; Customer Service (R3) handles attendance alert + parent complaint escalation; Inventory Manager (R4) handles DPP / material stock + book inventory; Marketer (R5) handles batch-start broadcast + result broadcast + festival offer broadcast; Back-Office (R6) handles payroll run + GST invoice batch + report card PDF generation; Personal Assistant (R7) handles owner's daily summary + AI timetable substitution recommendation.
- **WhatsApp-native parent communication** — not just proposal-level AiActionProposal rows (current state) but actual `whatsapp-service.ts` channel dispatch with pre-approved templates for attendance alert, fee reminder, result publish, doubt-reply, OTP login.
- **Per-action ROI tracking** — every AI action tagged `industry=coaching` and `vertical=coaching` so the coaching-specific ROI dashboard widget shows "AI saved ₹X by auto-reminding 200 parents → 38 paid before due date".
- **Copilot tools** `coaching.*` (86+ existing tools are vertical-neutral or salon/restaurant/medical-specific; zero are coaching-specific) — this PRD adds **17 coaching.* tools**: `coaching.admit_student`, `coaching.mark_attendance`, `coaching.create_exam_paper`, `coaching.grade_attempt`, `coaching.generate_report_card`, `coaching.publish_leaderboard`, `coaching.recommend_dpp`, `coaching.book_doubt_session`, `coaching.substitute_faculty`, `coaching.create_timetable`, `coaching.request_substitute`, `coaching.run_payroll`, `coaching.send_fee_reminder`, `coaching.ai_generate_paper`, `coaching.ai_analyze_performance`, `coaching.ai_answer_doubt`, `coaching.send_otp_whatsapp`, `coaching.verify_otp_whatsapp` (18 tools, but `admit_student` and `mark_attendance` are shared).
- **AI exam paper generation** from syllabus + difficulty + topic-weight via Z.AI LLM — no Indian coaching ERP does this end-to-end (NextOS/MyClassboard/PrepAI are standalone, not ERP-integrated).
- **AI doubt-solving chat** with RAG over the institute's own textbook PDFs in `KnowledgeDocument` / `DocumentChunk` — students ask "explain quadratic equation" → bot retrieves from uploaded NCERT + RD Sharma + institute's own DPP solutions → answers with citation; teacher escalation if low confidence.
- **AI performance insights** with parent narrative — weekly auto-generated "Aarav was weak in Calculus (mock 4: 32%) but improved to 68% (mock 6) after DPP #14. Recommend continuing daily 30-min Calculus practice." WhatsApp'd to parent.
- **AI timetable substitution** — teacher on leave → R7 Personal Assistant proposes substitute from faculty list based on subject + availability + rating + classes-taught-count → owner approves → timetable auto-updated + students notified.
- **Per-branch P&L + franchise royalty** — Classplus / Teachmint do NOT have this; VheTM does. Multi-branch coaching owner with franchise model needs per-branch P&L + per-franchise royalty (e.g. 15% of revenue to franchisor).
- **Branch royalty accounting** for franchise model — per-branch gross fee collection × royalty % = royalty due; auto-generated monthly royalty invoice to franchisor.
- **White-label branding** — logo, colors, app name, custom domain (via Next.js rewrites + CNAME) so the institute's parent app looks like the institute's own app (Classplus sells this; we include it).
- **Per-action ROI tracking for coaching AI Employees** — surface coaching-specific metrics on the existing `coach-roi-tab.tsx` widget: fee collected by AI reminders, attendance alerts sent by AI, exams generated by AI, doubts resolved by AI, report cards generated by AI — all with ₹ cost saved per action.

**MindStack AI's Coaching vertical will**:
1. **Reuse** the existing 4 Prisma models (CoachingBatch / CoachingStudent / CoachingFeeRecord / CoachingAttendance) + 7 API routes + 1,549-line dashboard tab — extend, do not duplicate.
2. **Reuse** the entire kirana stack (UniversalInvoice, UniversalPayment, etc.) for GST billing + Razorpay online fee payment + payment link generation + receipt PDF.
3. **Reuse** the AI Employee infrastructure (R1-R7 configs in `src/lib/ai-employee/configs.ts`, `employee-loop.ts`, `learning-loop.ts`, `supervisor.ts`, `triggers.ts`) — extend R1/R2/R3/R5/R6/R7's `tools` array to include `coaching.*` slugs.
4. **Reuse** the Copilot tool catalogue (86+ existing tools in `CopilotTool` Prisma table) — add 17 new `coaching.*` tool rows.
5. **Reuse** WhatsApp channels (`whatsapp-service.ts`, `whatsapp-templates.ts`) — pre-approve 5 coaching templates (fee_reminder, attendance_alert, result_published, doubt_reply, otp_login).
6. **Reuse** Razorpay (`razorpay-service.ts`) for online fee payment + Razorpay X for faculty payroll (where applicable).
7. **Reuse** `KnowledgeDocument` / `DocumentChunk` for textbook RAG (doubt-solving chat + AI exam paper generation).
8. **Reuse** `AssetPromotion` / `Broadcast` / `BroadcastRecipient` for batch-start broadcast + result broadcast + festival offer broadcast.
9. **Reuse** `AiActionProposal` / `AiActionLog` / `InsightReport` for audit trail + ROI tracking.
10. **Add admission CRM** (lead capture, source, followup, conversion %) — `CoachLead` + `CoachAdmission` models + WhatsApp lead auto-reply via R1.
11. **Add student management with parent OTP login** — extend `CoachingStudent` with `parentOtpHash` + `CoachParentOtp` model + WhatsApp OTP template.
12. **Add batch management with capacity + waitlist + transfer + promotion** — extend `CoachingBatch` with `waitlistCapacity` + new `CoachBatchWaitlistEntry` model (or via `CoachAdmission` status flow).
13. **Add timetable with clash-detection** — `CoachTimetable` + `CoachTimetableSlot` models + clash-detection lib (`detectTimetableClash` — checks teacher + room + batch overlap).
14. **Add attendance with parent auto-notify + 3-day/5-day/7-day escalation** — new `CoachAttendanceAlert` model + lib (`notifyAbsentParent` + escalation chain).
15. **Add fee management with scholarships + refunds + GST** — extend `CoachingFeeRecord` with `invoiceId`, `scholarshipId`, `refundOf`, `lateFeeAmount`, `gstRate`, `gstAmount` + new `CoachScholarship` model + `CoachFeeRefund` model.
16. **Add exams + test series + DPP + mock tests + question bank** — `CoachExam`, `CoachTestSeries`, `CoachDpp`, `CoachMockTest`, `CoachQuestion`, `CoachAttempt` models + AI grading for MCQ + negative marking + percentile + rank.
17. **Add report cards + performance analytics + leaderboard** — `CoachReportCard`, `CoachPerformanceAnalytics`, `CoachLeaderboard` models + PDF marksheet + subject-wise trend + class/batch rank + scholarship eligibility flag.
18. **Add video library + live virtual classroom** — `CoachVideo`, `CoachVideoView`, `CoachLiveClass` models + S3-compatible storage abstraction (`VideoStorage` lib — swappable backend Cloudflare R2 / Wasabi / local / S3) + Jitsi Meet iframe integration (open-source, self-hostable) + auto-recording → auto-stored to video library + attendance auto-captured from Jitsi participant log.
19. **Add faculty mgmt + payroll + leave + substitution** — `CoachFaculty`, `CoachPayroll`, `CoachLeaveRequest`, `CoachSubstitution` models + per-class payout + monthly payroll via `UniversalPayment` + leave request/approve + substitute assignment.
20. **Add multi-branch with per-branch P&L + franchise royalty** — `CoachBranch`, `CoachBranchUser`, `CoachRoyalty` models + per-branch dashboard + monthly royalty invoice to franchisor.
21. **Add AI exam paper generation** — `CoachAiPaper` model + pipeline `generateExamPaper(syllabus, difficulty, topicWeight, count) → LLM → questions + answer key` (Phase 3).
22. **Add AI doubt-solving chat** — `CoachDoubt` model + chat loop with RAG over `KnowledgeDocument` + `DocumentChunk` + teacher escalation on low confidence (Phase 3).
23. **Add AI performance insights** — `CoachAiAnalysis` model + weekly auto-analysis per student + parent narrative + remedial DPP recommendation (Phase 3).
24. **Add AI timetable substitution** — `CoachAiTimetableSubstitution` model + R7 Personal Assistant proposes substitute + owner approves + timetable auto-updated (Phase 4).
25. **Add AI WhatsApp fee reminders** — extend R2 Salesperson's `coaching.send_fee_reminder` tool with actual WhatsApp dispatch (not just AiActionProposal) — fee due date + 3 days + 7 days, with Razorpay payment link.
26. **Add white-label branding** — `CoachWhiteLabelSetting` model + logo + colors + app name + custom domain via Next.js rewrites (Phase 4).
27. **Add per-action ROI tracking for coaching AI Employees** — surface coaching-specific filters on the existing `AiActionProposal` + `AiActionLog` dashboard widget (Phase 4).

---

## 2. Target Users — Three Personas

### Persona 1: **Multi-branch JEE/NEET coaching owner Rajesh** (Pune, 3 branches)
- **Sub-type**: `test_prep_multi_branch` (JEE Main + Advanced + NEET + CET + Foundation 11th/10th)
- **Institutes**: 3 branches (Pune Deccan HQ, Pune Kothrud, Pune Baner) — 1,200 students total, 40 faculty, 18 admin staff
- **Annual revenue**: ₹3 crore/year (₹1.2cr branch Deccan + ₹1cr Kothrud + ₹80L Baner); average ₹25K/student/year
- **Fees**: ₹1.25L for JEE 2-year, ₹1.45L for NEET 2-year, ₹45K for CET crash, ₹80K for Foundation 11th/12th
- **Scholarship**: 30% of students on scholarship (merit 25-100%, sibling 10%, single-girl-child 15%)
- **GST**: Exempt up to ₹7.5L per service per FY (CBSE/ICSE exam coaching) — but exam fee + material fee + hostel fee (18%) billed separately via UniversalInvoice; exam fee alone is ₹10L/year (GST = ₹1.8L)
- **Top pains**:
  - **Admission funnel leakage** — 2,500 enquiries/year, only 1,200 converted (48%); no source tracking; no followup SLA; lost 30% to no-followup.
  - **Batch capacity chaos** — 4 batches per course × 6 courses = 24 batches; manual capacity; new admission discovered no seat 2 days later; no waitlist.
  - **Attendance without parent notification** — teacher marks in register; parent finds out child skipped only at fee-due date.
  - **Fee leakage + scholarship tracking lost** — scholarships given ad-hoc; no central record; duplicate scholarships; no refund tracking; no GST invoice for exam fee.
  - **Manual exam paper creation** — 4 teachers × 30 exams/year × 3 hours = 360 hours/year = ₹4.5L of teacher time on paper creation (at ₹1,250/hour loaded cost).
  - **No test-series analytics** — students take 30 mock tests/year; no subject-wise trend; no weak topic; no remedial DPP recommendation.
  - **No video library** — student misses class → no recording; revision → no recorded lectures.
  - **No live class** — pandemic wave → no online infrastructure; Zoom free 40-min cut.
  - **No doubt-solving at 11 PM** — student stuck at night; teacher replies next morning; momentum lost.
  - **No leaderboard** — no gamification; no engagement; renewals low.
  - **No faculty payroll** — Excel + cash; disputes on payout; no leave tracking; no PF/ESI for 40 faculty.
  - **No multi-branch P&L** — cannot see which branch is profitable; no consolidated dashboard.
  - **No GST for fee invoices** — exam fee 18% GST; not invoiced; risk of notice.
  - **No refund handling** — student drops mid-term; parent demands refund; no policy; manual negotiation.
  - **No timetable clash detection** — same teacher double-booked across branches; same room double-booked; manual calendar.
- **Dream**: "Tell me which branch is profitable. Auto-remind parents when child is absent. Auto-generate exam papers from syllabus. Auto-solve doubts at 11 PM. Send me a daily summary on WhatsApp. Auto-generate GST invoice for exam fee. Track faculty payroll. Detect timetable clashes before they happen."

### Persona 2: **Single-branch K-12 tutoring center owner Sunita** (Bangalore, 1 center)
- **Sub-type**: `k12_single_branch` (Class 6-12 CBSE/ICSE/State Board — Maths, Science, English, Social Studies)
- **Center**: 1 center (Indiranagar) — 300 students total, 12 faculty (3 Maths, 3 Science, 2 English, 2 Social, 2 admin), 4 admin staff
- **Annual revenue**: ₹50 lakh/year; average ₹17K/student/year
- **Fees**: ₹15K/year for Class 6-10, ₹25K/year for Class 11-12 (Science stream), ₹30K/year for Class 12 (PCMB)
- **Scholarship**: 10% of students on scholarship (merit 20-50%, financial need 30-100%)
- **GST**: Exempt (below ₹7.5L per service per FY threshold)
- **Top pains**:
  - **Parent communication** — 300 parents; WhatsApp group of 50 each = 6 groups; teacher's personal number spammed at 11 PM.
  - **Attendance** — manual register; parent doesn't know child skipped; discovered 30 days later.
  - **Exam paper creation** — CBSE-pattern; teacher spends 2 hours/paper × 6 exams/month × 12 teachers = 144 hours/month on paper creation.
  - **Report cards** — quarterly marksheet; manual entry; PDF generation; WhatsApp to parent individually (300 PDFs).
  - **Doubt-solving** — student stuck at night; parent can't help; teacher replies next morning.
  - **Faculty payroll** — 12 faculty paid ₹15K-40K/month; Excel; no leave tracking; no PF/ESI.
  - **No leaderboard** — parents ask "what's my child's rank?"; no answer; no engagement.
  - **No video library** — student misses class → no recording; no revision material.
  - **No online fee payment** — parents pay cash/UPI to teacher's personal account; no record; no receipt; no GST invoice.
  - **No parent OTP login** — parents call to ask "what's my child's attendance?"; no portal.
- **Dream**: "Parents log in via WhatsApp OTP and see attendance, fees, results. AI generates exam papers from CBSE syllabus. AI solves doubts at 11 PM. AI generates report cards with subject-wise trends. AI sends fee reminders + Razorpay payment link. No more 11 PM WhatsApp spam on my teachers."

### Persona 3: **Hobby/skill coaching academy owner Meera** (Chennai, 1 center — music + dance + coding academy)
- **Sub-type**: `hobby_skill_single_branch` (Bharatanatyam, Carnatic music, Keyboard, Coding for Kids, Abacus, Vedic Math, Public Speaking)
- **Center**: 1 center (Adyar) — 100 students total, 5 faculty (1 Bharatanatyam, 1 Carnatic music, 1 Keyboard, 1 Coding, 1 Abacus/Vedic Math), 1 admin staff
- **Annual revenue**: ₹20 lakh/year; average ₹20K/student/year
- **Fees**: ₹18K/year for music/dance (weekly 1-hour class), ₹25K/year for coding (weekly 2-hour class), ₹12K/year for abacus (weekly 1-hour class)
- **Scholarship**: 5% of students on scholarship (merit 20-50%, talent 30-100%)
- **GST**: Exempt (below ₹7.5L per service per FY threshold)
- **Top pains**:
  - **No batch management** — classes are 1-1 or 1-4; no formal batch; no capacity tracking; waitlist management ad-hoc.
  - **No attendance** — teacher marks in register; parent doesn't know child skipped.
  - **No exam** — annual recital/exam; manual; no central record; no certificate generation.
  - **No video library** — student wants to revise a dance step → no recording.
  - **No live class** — pandemic wave → no online infrastructure.
  - **No parent communication** — WhatsApp group; teacher's personal number spammed.
  - **No fee tracking** — cash + UPI to teacher's personal; no record; no receipt.
  - **No faculty payroll** — 5 faculty paid per-class (₹500/class); Excel; no leave tracking.
  - **No certificate generation** — annual certificate given on paper; no digital certificate.
- **Dream**: "Parents log in via WhatsApp OTP and see attendance + fees. AI auto-reminds parents when child is absent. Video library for revision. Online fee payment via Razorpay. Auto-generate annual certificate with my logo. White-label my parent portal as 'Meera's Academy' app."

---

## 3. Functional Requirements

For each feature, write 3-6 bullet points explaining what it does + acceptance criteria.

### 3.1 Admission CRM (lead capture from widget + WhatsApp + walk-in, follow-ups, conversion tracking)
- Capture leads from 3 sources: (a) website widget (embedded `CoachLead` form), (b) WhatsApp enquiry via R1 Receptionist (auto-reply with admission form link + auto-create `CoachLead`), (c) walk-in (admin manually creates via dashboard).
- Lead fields: `name`, `phone`, `email`, `courseInterest`, `source` (website / whatsapp / walk_in / referral / google_form / hoarding / pamphlet), `campaignCode` (UTM), `assignedTo` (faculty / admin), `status` (new / contacted / visited / demo_attended / converted / lost), `followupDate`, `followupNotes` (history JSON), `convertedStudentId` (when status=converted).
- Followup workflow: `assignedTo` user gets daily WhatsApp reminder (R6 Back-Office) at 9 AM with list of today's followups; when followup done, admin logs `followupNotes` + advances `status`; if `followupDate` passes without contact, auto-escalate to owner via `AiActionProposal`.
- Conversion tracking: dashboard shows conversion % by source (`website 12%`, `whatsapp 18%`, `walk_in 35%`, `referral 42%`) + by `assignedTo` (faculty-wise conversion) + by `courseInterest` (JEE 35%, NEET 28%, CET 18%); funnel view (new → contacted → visited → demo → converted).
- **Acceptance criteria**: (a) Lead created within 200ms of WhatsApp enquiry auto-reply; (b) Conversion % dashboard refreshes daily via scheduled job; (c) Followup reminders sent at 9 AM via `Broadcast` channel; (d) Lost-leads (status=lost) auto-archived after 90 days; (e) Source attribution captured on every lead.

### 3.2 Student Management (with parent/guardian OTP login, dual profile, sibling tracking)
- Extend `CoachingStudent` with `parentOtpHash`, `parentOtpExpiresAt`, `secondaryParentPhone`, `siblingsJson` (array of student IDs — sibling discount auto-applied on fee creation if 2+ siblings enrolled).
- Parent OTP login: parent enters phone → `CoachParentOtp` row with `code` (6-digit), `expiresAt` (10 min), `attemptCount` (max 5) → WhatsApp OTP template sent → parent enters code → JWT issued for `parentPortalRole` (read-only access to their child's attendance, fees, results, doubts, broadcasts).
- Dual profile: each student has `Student Profile` (the student's academic record — attendance, exams, DPPs, performance) + `Parent Profile` (parent's contact + auth + portal access + communication preferences).
- Sibling tracking: `siblingsJson` array + UI shows "2 siblings enrolled — 10% sibling discount applied on fee creation"; auto-detect by matching `parentPhone`.
- **Acceptance criteria**: (a) OTP delivered via WhatsApp within 5 seconds; (b) OTP valid for 10 minutes, max 5 attempts; (c) Parent JWT expires in 7 days; (d) Sibling discount auto-applied on fee create if 2+ siblings; (e) Parent portal shows read-only view of their child's records.

### 3.3 Batch Management (capacity, waitlist, transfer, promotion at session-end)
- Extend `CoachingBatch` with `waitlistCapacity` (default 10), `branchId` (Phase 2 multi-branch), `academicYear` (e.g. "2025-26"), `promotionBatchId` (next batch at session-end).
- Batch capacity check: `currentStudentsCount < maxStudents` for admission; on admission, if batch full, auto-add to waitlist (`CoachBatchWaitlistEntry` model — `studentId`, `batchId`, `position`, `addedAt`); when a student drops, auto-promote top-of-waitlist + WhatsApp notify parent.
- Batch transfer: admin transfers student from Batch A to Batch B (capacity check); auto-log transfer in `CoachAdmission.transferHistory` JSON; auto-adjust fees if batch fee differs.
- Batch promotion at session-end: when `CoachingBatch.status = completed`, auto-creates next-academic-year batch (e.g. "JEE Morning Batch A 2026-27") and prompts admin to promote students (auto-enroll in next batch with fee record carry-forward).
- **Acceptance criteria**: (a) Waitlist auto-promotes on drop-out within 24 hours; (b) Transfer respects target batch capacity; (c) Promotion creates next-year batch + enrolls promoted students + generates fee records; (d) Batch card in UI shows capacity bar + waitlist count; (e) Drop-out triggers waitlist promotion + parent notification via WhatsApp.

### 3.4 Timetable (clash detection, teacher availability, room capacity, recurring + one-off)
- `CoachTimetable` model: `batchId`, `academicYear`, `effectiveFrom`, `effectiveTo`, `status` (draft / active / archived); `CoachTimetableSlot` model: `timetableId`, `dayOfWeek` (Mon-Sun) or `specificDate` (one-off), `startTime`, `endTime`, `subject`, `facultyId` (CoachFaculty), `roomId` (free-text or `CoachRoom` if added — for Phase 2 keep as string), `topic`, `slotType` (lecture / lab / test / revision / doubt_session).
- Clash detection lib `detectTimetableClash(timetableSlot, existingSlots)`: returns array of clashes — same `facultyId` overlap (teacher clash), same `roomId` overlap (room clash), same `batchId` overlap (batch clash), same `batchId` student overlap (student already in another batch at same time).
- Teacher availability: `CoachFaculty.availabilityJson` (per-day availability window + leave calendar); clash detection also checks faculty availability.
- Room capacity: `CoachRoom.capacity` (Phase 2 — optional) — clash detection also checks room capacity vs batch `maxStudents`.
- Recurring + one-off: recurring slots use `dayOfWeek`; one-off slots use `specificDate`; one-off overrides recurring (e.g. holiday override — `CoachHoliday` model with `date`, `reason`, `batchIdsJson` or null = all batches).
- **Acceptance criteria**: (a) Clash detection returns all 4 clash types within 100ms; (b) Slot create blocks if any clash found (with override option for admin); (c) Holiday overrides recurring slots for that date; (d) Timetable viewable per-batch / per-faculty / per-room / per-day; (e) Weekly view + daily view + agenda view in UI.

### 3.5 Attendance (manual, biometric via face-recognition optional, auto-notify parent on absent + 3-day absent + 5-day absent escalation)
- Manual: teacher marks attendance per-batch per-session via dashboard `coach-attendance-tab.tsx` — 3 clicks per student (present / absent / late); auto-stamp `markedAt` + `markedBy` (faculty).
- Face recognition (Phase 5+ optional — NOT in Phase 1-4): document approach — `face-api.js` in-browser for client-side face landmark + recognition, or Python microservice with `deepface` library; faculty takes class photo at start → system identifies each student face → marks present. Document in `docs/face-recognition-attendance.md` (Phase 5+).
- Parent auto-notify on absent: when `CoachingAttendance.status = absent`, auto-fire WhatsApp template `attendance_alert` to `parentPhone` within 5 minutes of marking — "Hi {parentName}, {studentName} was absent from {batchName} on {date}. Please contact the institute if there is a reason. Reply 'NOTED' to acknowledge."
- 3-day absent escalation: if 3 consecutive absences, escalate to parent via WhatsApp template `attendance_alert_3day` — "Hi {parentName}, {studentName} has been absent for 3 consecutive days from {batchName}. Please schedule a meeting with the institute. Reply 'MEETING' to schedule."
- 5-day absent escalation: if 5 consecutive absences, escalate to parent via WhatsApp + create `AiActionProposal` for owner (R3 Customer Service) — "Student {studentName} 5-day absent — recommend parent meeting + fee-refund review".
- **Acceptance criteria**: (a) Attendance marked within 200ms per student; (b) Parent auto-notified within 5 minutes; (c) Escalation chain (3-day, 5-day) auto-fires via scheduled job; (d) Attendance report per-student per-month (% present, days absent, late); (e) Bulk attendance (mark all present) for fast marking.

### 3.6 Fee Management (structure: tuition + exam + material + one-time, partial payments, refunds, scholarships, late-fee, GST invoice via UniversalInvoice, reminders via WhatsApp on due date + 3 days + 7 days, Razorpay online payment)
- Fee structure: `CoachFeeStructure` model (Phase 2 — extends `CoachingFeeRecord` with `structureId` foreign key): per-batch per-course fee split into `tuition` (GST-exempt up to ₹7.5L), `exam` (18% GST), `material` (18% GST), `registration` (one-time, 18% GST), `lab` (18% GST), `library` (18% GST) — separate `UniversalInvoice` per GST-applicable component.
- Partial payments: `CoachingFeeRecord` supports `amountPaid` < `amount` → status stays `partial`; UI shows progress bar; parent can pay remaining via Razorpay link.
- Refunds: `CoachFeeRefund` model — `originalFeeId`, `refundAmount`, `refundReason`, `refundDate`, `refundMode` (cash / UPI / Razorpay), `creditNoteInvoiceId` (UniversalInvoice kind=credit_note); auto-reverse scholarship if refund > 50%; auto-reverse GST on refund.
- Scholarships: `CoachScholarship` model — `studentId`, `type` (merit / sibling / single_girl_child / financial_need / talent / early_bird), `percentage` (0-100), `validFrom`, `validTo`, `renewalCondition` (e.g. "rank < 50 in next mock"), `approvedBy`, `status` (active / expired / revoked); auto-applied on fee create.
- Late-fee: `CoachLateFeeConfig` model — per-batch late-fee (₹100/day after due date, max ₹1,000); auto-levy on `CoachingFeeRecord.status = overdue` after 7 days.
- GST invoice: when fee has GST-applicable component (exam / material / lab / library / registration), auto-create `UniversalInvoice` with HSN 999293 (coaching) for tuition (exempt) and HSN 998314 / 9983 (exam/material) for taxable — line items split.
- WhatsApp reminders: on due date (T-0), T+3, T+7 — auto-fire WhatsApp template `fee_reminder` with Razorpay payment link — "Hi {parentName}, fee installment of ₹{amount} for {studentName} is due on {date}. Pay now: {razorpayLink}. Late fee of ₹100/day applies after {T+7}.";
- Razorpay online payment: use existing `razorpay-service.ts` + `UniversalPayment` — payment link generated via Razorpay Payment Links API; on payment, webhook updates `CoachingFeeRecord.status = paid` + `UniversalPayment.status = captured`.
- **Acceptance criteria**: (a) Fee structure per-batch per-course configured once; (b) GST auto-split into exempt vs taxable line items; (c) Refund auto-generates credit note + reverses scholarship + reverses GST; (d) WhatsApp reminder sent on T-0, T+3, T+7 with Razorpay link; (e) Razorpay payment updates fee status within 30 seconds of webhook; (f) Late-fee auto-levy after T+7.

### 3.7 Exams + Test Series + Mock + DPP (paper creation — manual + AI, question bank, multiple subjects, MCQ + subjective, auto-grading for MCQ, negative marking, ranking, percentile, AI exam analysis)
- `CoachExam` model: `name`, `batchId`, `subject` (Physics / Chemistry / Maths / Biology / English / GK), `examDate`, `totalMarks`, `durationMinutes`, `passPercentage`, `negativeMarkPerWrongAnswer` (default 0), `questionPaperJson` (array of `{questionId, marks, negativeMarks}`), `answerKeyJson` (released after exam), `status` (draft / scheduled / live / completed / results_published).
- `CoachTestSeries` model: collection of `CoachExam`s grouped (e.g. "JEE Main 2026 Mock Test Series" — 30 mocks); per-student enrollment; per-mock analytics roll-up.
- `CoachDpp` (Daily Practice Problem): `name`, `batchId`, `subject`, `topic`, `scheduledDate`, `questionsJson` (5-15 questions), `durationMinutes` (default 30), `timerEnabled` (Boolean), `submissionDeadline`, `gradingMode` (auto / manual / mixed).
- `CoachMockTest`: subset of `CoachExam` with `isMock = true`; full-syllabus; simulated JEE/NEET pattern; ranks generated across all enrolled students.
- `CoachQuestion` model: `subject`, `topic`, `difficulty` (easy / medium / hard), `questionType` (mcq_single / mcq_multiple / subjective / numerical / assertion_reason / match_the_following), `questionText`, `optionsJson` (for MCQ), `correctAnswerJson`, `solutionText`, `marks`, `negativeMarks`, `tagsJson` (topic tags), `sourceTextbook`, `sourceChapter`, `createdBy` (faculty / AI), `aiGenerated` (Boolean).
- `CoachAttempt` model: `examId` (or `dppId` / `mockTestId`), `studentId`, `startedAt`, `submittedAt`, `answersJson` (per-question answer), `autoGradedMarks`, `manualGradedMarks`, `totalMarks`, `rank`, `percentile`, `status` (in_progress / submitted / graded / published).
- Auto-grading for MCQ: `autoGradeAttempt(attemptId)` — compares each MCQ answer to `correctAnswerJson`; calculates marks + negative-mark deduction; sets `autoGradedMarks` + `status = graded` (if no subjective) / `status = needs_manual_grading` (if any subjective).
- Negative marking: per-question `negativeMarks` field; auto-deduct on wrong MCQ.
- Ranking + percentile: `generateExamRanking(examId)` — ranks all attempts by `totalMarks` desc; percentile = (attempts below / total attempts) × 100; ties broken by `submittedAt` (faster first).
- AI exam analysis (Phase 3): `CoachAiAnalysis` model — per-student per-exam analysis — subject-wise score, topic-wise score (based on `CoachQuestion.topic`), weak topics, strong topics, predicted rank in next mock, recommended DPPs from `CoachDpp.topic` matching weak topics.
- **Acceptance criteria**: (a) Exam create within 500ms; (b) Auto-grading within 2 seconds per attempt; (c) Rank + percentile generated within 5 seconds for 1,000 attempts; (d) Subjective answers flagged for manual grading; (e) Negative marking auto-applied; (f) AI exam analysis generated per student within 30 seconds of attempt publish (Phase 3).

### 3.8 Report Cards + Performance Analytics + Leaderboard (marksheet PDF, subject-wise trends, class rank, batch rank, percentile, top-3, scholarship eligibility, parent share on WhatsApp)
- `CoachReportCard` model: `studentId`, `academicYear`, `term` (Q1 / Q2 / Q3 / Q4 / Final), `examIdsJson` (array of exams included), `subjectWiseMarksJson` (subject → {marks, maxMarks, percentage, rank}), `totalMarks`, `totalMaxMarks`, `percentage`, `classRank`, `batchRank`, `percentile`, `attendancePercent`, `teacherRemarks`, `aiGeneratedNarrative` (Phase 3 — AI summary of performance + improvement areas), `pdfUrl`, `generatedAt`, `status` (draft / published).
- Subject-wise trends: dashboard chart — per-student per-subject marks across last 6 exams (line chart); per-student per-topic mastery (radar chart); class average overlay.
- Class rank + batch rank + percentile: `classRank` = rank within batch; `batchRank` = rank across all batches of same course; `percentile` = national estimate based on JEE/NEET historical distribution.
- Top-3: dashboard widget — top-3 students per batch per exam with photo + marks + rank badge; auto-broadcast top-3 to batch WhatsApp group (R5 Marketer).
- Scholarship eligibility: `CoachScholarship` with `renewalCondition` (e.g. "rank < 50 in next mock") → on result publish, auto-check + flag for renewal / revocation.
- Parent share on WhatsApp: on `CoachReportCard.status = published`, auto-fire WhatsApp template `result_published` to `parentPhone` with PDF link — "Hi {parentName}, {studentName}'s {term} report card is ready. Class rank: {classRank}/{batchSize}. View PDF: {pdfUrl}. AI narrative: {aiGeneratedNarrativeSnippet}."
- Leaderboard: `CoachLeaderboard` model — per-batch per-term leaderboard (top-50 students by total marks); per-course all-batches leaderboard (top-100); weekly leaderboard (DPP performance); auto-update on every attempt publish.
- **Acceptance criteria**: (a) Report card PDF generated within 5 seconds via existing `invoice-pdf.ts` pattern; (b) Subject-wise trends chart refreshes on new attempt; (c) Top-3 auto-broadcast within 1 hour of result publish; (d) Scholarship renewal auto-flagged on rank change; (e) Leaderboard refreshes on every attempt publish.

### 3.9 Video Library (upload, streaming, chaptered, restricted by batch, view-tracking)
- `CoachVideo` model: `title`, `description`, `batchIdsJson` (restrict to specific batches — empty = all batches), `subject`, `chapter`, `topic`, `videoUrl` (S3-compatible URL), `thumbnailUrl`, `durationSeconds`, `fileSizeBytes`, `uploadedBy`, `uploadedAt`, `transcodedJson` (multiple resolutions — 240p / 360p / 720p / 1080p), `status` (uploading / processing / ready / failed), `viewCount` (denormalized), `likesCount`, `isDownloadable` (default false).
- Upload: drag-and-drop in dashboard → upload to S3-compatible storage via `VideoStorage` lib (swappable backend: Cloudflare R2 / Wasabi / local / S3) → auto-generate thumbnail via ffmpeg → transcode multiple resolutions (HLS playlist).
- Streaming: HLS playlist (m3u8) via Next.js API route `/api/v1/coaching/videos/[id]/stream` → returns 302 redirect to signed S3 URL with expiry; client uses `<video>` tag with HLS.js (for browsers that don't natively support HLS).
- Chaptered: `CoachVideoChapter` model (or chaptersJson) — `startTime`, `endTime`, `title` — UI shows chapter list; click to seek.
- Restricted by batch: `batchIdsJson` array; if empty = all batches; if specific batches = only students in those batches can view; parent JWT scope check — parent of student in restricted batch can view.
- View-tracking: `CoachVideoView` model — `videoId`, `studentId`, `startedAt`, `watchedSeconds`, `lastPosition` (resume-where-you-left-off), `completedAt` (if watched ≥ 90%); dashboard view — "watched 30% of videos this month" per student.
- **Acceptance criteria**: (a) Upload + transcode + thumbnail within 60 seconds for 10-min 1080p video; (b) Signed URL expiry 1 hour; (c) View restricted to enrolled batches; (d) Resume-where-you-left-off works across sessions; (e) View-tracking accurate to second.

### 3.10 Live Virtual Classroom (schedule, join link, recording auto-stored to video library, attendance auto-captured, chat)
- `CoachLiveClass` model: `title`, `batchId`, `subject`, `facultyId`, `scheduledStartAt`, `scheduledEndAt`, `jitsiRoomName` (auto-generated — `tenant-{batchId}-{timestamp}`), `jitsiJwtToken` (per-participant signed JWT — moderator for faculty, audience for students), `recordingEnabled` (default true), `recordingUrl` (after class ends), `status` (scheduled / live / completed / cancelled), `attendanceJson` (auto-captured from Jitsi participant log — array of `{participantId, joinedAt, leftAt, durationSeconds}`), `chatTranscriptJson` (saved chat messages).
- Schedule: admin or faculty creates `CoachLiveClass` linked to batch + timetable slot; auto-create Jitsi room via Jitsi Meet external API (open-source, self-hostable on `meet.jit.si` for dev or self-hosted Jitsi on `live.{customDomain}` for prod).
- Join link: dashboard "Join Live Class" button → opens Jitsi iframe with JWT (faculty as moderator, students as audience with ask-to-speak); parents (with parent JWT) can join as audience-only.
- Recording auto-stored: Jitsi recording (Jibri) auto-starts if `recordingEnabled = true` → on class end, webhook stores recording to `VideoStorage` → auto-creates `CoachVideo` row with `batchIdsJson = [batchId]` for student revision; faculty can edit title/description.
- Attendance auto-captured: Jitsi participant join/leave events (via Jitsi external API iframe postMessage) → auto-update `attendanceJson`; on class end, auto-create `CoachingAttendance` rows (status = present if duration ≥ 50% of class duration, else late) per participant.
- Chat: in-Jitsi chat saved to `chatTranscriptJson` on class end; student can re-read after class.
- **Acceptance criteria**: (a) Jitsi room created within 1 second; (b) JWT valid for class duration + 30 minutes; (c) Recording auto-stored within 5 minutes of class end; (d) Attendance auto-captured per participant; (e) Live class max duration 90 minutes (configurable); (f) Custom domain via Next.js rewrites (`live.{customDomain}` → Jitsi server).

### 3.11 Faculty Management + Payroll + Leave (faculty profile, subject, classes taken, per-class payout, monthly payroll via UniversalPayment, leave request + approval, substitute assignment)
- `CoachFaculty` model: `name`, `phone`, `email`, `subjectsJson` (array of subjects taught), `batchesJson` (array of batch IDs), `joiningDate`, `exitDate`, `employmentType` (full_time / part_time / per_class / visiting), `payoutType` (monthly_salary / per_class / per_batch / per_student), `payoutAmount` (per-class ₹500, per-month ₹40K), `bankAccountJson` (account number, IFSC, account holder name), `panNumber`, `aadhaarNumber` (encrypted), `rating` (denormalized from student feedback), `classesTaken` (denormalized count), `isActive` (Boolean), `availabilityJson` (per-day availability window for clash detection).
- Classes taken: `CoachFacultyClassLog` model — `facultyId`, `batchId`, `subject`, `topic`, `date`, `durationMinutes`, `timetableSlotId` — auto-created when faculty marks attendance for a batch (per-session) or when live class ends.
- Per-class payout: `CoachPayroll` model — `facultyId`, `payPeriod` (YYYY-MM), `payoutType`, `payoutAmount`, `classesCount`, `totalPayout`, `deductionsJson` (PF/ESI/TDS — Phase 5+), `netPayout`, `status` (draft / approved / paid), `paidAt`, `universalPaymentId` (UniversalPayment link when paid via Razorpay X).
- Monthly payroll: scheduled job on 1st of every month — auto-generate `CoachPayroll` per faculty based on `CoachFacultyClassLog` count + `payoutAmount`; R6 Back-Office reviews → owner approves → Razorpay X payout via `UniversalPayment` (method = razorpay).
- Leave request: `CoachLeaveRequest` model — `facultyId`, `leaveType` (casual / sick / earned / unpaid / sabbatical), `fromDate`, `toDate`, `reason`, `status` (pending / approved / rejected), `approvedBy`, `approvedAt`, `substituteFacultyId` (if approved + substitute assigned).
- Substitute assignment: on leave approval, auto-fire R7 Personal Assistant with command "Find substitute for {faculty} for {batch} on {date} — propose from faculty list with same subject + availability + rating" → owner approves → auto-create `CoachSubstitution` row → auto-update timetable slot for that date → WhatsApp notify students "Today's class by {originalFaculty} will be taken by {substituteFaculty}".
- **Acceptance criteria**: (a) Faculty CRUD within 200ms; (b) Classes-taken count auto-incremented on attendance mark; (c) Payroll auto-generated on 1st of month; (d) Razorpay X payout via UniversalPayment within 1 hour of approval; (e) Leave request → substitute assignment within 1 hour; (f) Substitute WhatsApp notification within 30 seconds of assignment.

### 3.12 Parent App / Portal (OTP login, view attendance, fees, results, doubt-chat with teacher, broadcast messages)
- Parent OTP login (see 3.2): parent enters phone → OTP via WhatsApp → JWT for `parentPortalRole` → read-only access to their child's records.
- View attendance: monthly calendar with present/absent/late color-coded; total attendance %; consecutive absence alerts; 30-day / 90-day / year-to-date views.
- View fees: outstanding fees list + payment history + Razorpay "Pay Now" button → on payment, auto-update fee status + invoice PDF download.
- View results: list of report cards (PDF download) + subject-wise trends chart + class rank + batch rank + percentile + AI narrative (Phase 3).
- Doubt-chat with teacher: `CoachDoubt` model — parent (or student) raises a doubt via WhatsApp / portal → assigned to subject faculty → faculty replies within SLA (default 4 hours, escalation to owner if missed); Phase 3 — AI pre-answer via RAG over textbook PDFs.
- Broadcast messages: institute broadcasts (R5 Marketer) appear in parent portal "Notifications" tab — batch announcements, fee reminders, result publications, festival offers, holiday notices.
- **Acceptance criteria**: (a) OTP login within 10 seconds; (b) All 5 views (attendance/fees/results/doubts/broadcasts) load within 2 seconds; (c) Razorpay "Pay Now" works from parent portal; (d) Doubt-chat SLA tracked + escalated; (e) Broadcasts marked read/unread per parent.

### 3.13 Multi-branch Management (branch CRUD, per-branch P&L, branch royalty for franchise model)
- `CoachBranch` model: `name`, `address`, `city`, `state`, `phone`, `email`, `managerId` (User — branch head), `isFranchise` (Boolean — false = owned, true = franchise), `franchiseOwnerName`, `franchiseOwnerPhone`, `royaltyPercent` (default 15% — for franchise model), `gstNumber`, `openedAt`, `status` (active / suspended / closed).
- `CoachBranchUser` model: `branchId`, `userId`, `role` (branch_admin / faculty / staff), `canViewPnL` (Boolean — admin only), `canEditFees` (Boolean), `canEditAttendance` (Boolean).
- Per-branch P&L: dashboard widget — per-branch revenue (sum of `CoachingFeeRecord.amount` where `batch.branchId = branchId` and `status = paid`), per-branch expenses (sum of `Expense.amount` where `branchId`), per-branch faculty payout (sum of `CoachPayroll.totalPayout`), per-branch net profit; consolidated multi-branch P&L view.
- Branch royalty (franchise): per-branch monthly royalty = `grossFeeCollection × royaltyPercent` → auto-generate monthly royalty invoice via `UniversalInvoice` (kind=invoice) → franchisor (main branch) receives royalty → franchise branch's `Expense` debited.
- Inter-branch faculty sharing: faculty can be assigned to multiple branches (subject to availability + timetable clash detection across branches); faculty payout per-branch tracked.
- Inter-branch student transfer: student transfers from Branch A to Branch B (e.g. family relocation) — auto-transfer `CoachingStudent.branchId` + auto-adjust fees if branch fee differs.
- **Acceptance criteria**: (a) Branch CRUD within 200ms; (b) Per-branch P&L dashboard refreshes daily; (c) Royalty invoice auto-generated on 1st of month for franchise branches; (d) Faculty multi-branch assignment with cross-branch clash detection; (e) Inter-branch student transfer auto-adjusts fees.

### 3.14 AI Exam Paper Generation (from syllabus + difficulty + topic-weight, MCQ + subjective, with answer key)
- `CoachAiPaper` model: `batchId`, `subject`, `examName`, `syllabusJson` (array of `{chapter, topics[], weightagePercent}`), `difficultyDistribution` (easy 30% / medium 50% / hard 20% — configurable), `totalMarks`, `durationMinutes`, `questionTypeDistribution` (mcq 80% / subjective 20% — configurable), `questionCount`, `generatedQuestionsJson` (array of `CoachQuestion` IDs generated), `answerKeyJson`, `status` (draft / generated / approved / published), `generatedBy` (AI — `coaching.ai_generate_paper` tool), `approvedBy` (faculty / owner), `llmModelUsed`, `llmTokenCount`, `llmCostInr`.
- Pipeline `generateExamPaper(input)`:
  1. Validate `syllabusJson` + `difficultyDistribution` + `questionTypeDistribution` + `questionCount`.
  2. Compute per-topic question count = `questionCount × weightagePercent / 100`.
  3. For each topic, query `CoachQuestion` table for matching `subject + topic` with `difficulty` per distribution — if existing questions suffice, use them; else fall back to LLM generation.
  4. For LLM-generated questions, call Z.AI LLM with prompt: "Generate {count} {difficulty} {questionType} questions on {topic} for {subject} {course} — total marks {marks} per question — answer key included — for {examName}".
  5. Save generated questions to `CoachQuestion` with `aiGenerated = true` + `createdBy = AI`.
  6. Compile `questionPaperJson` (ordered array) + `answerKeyJson`.
  7. Auto-grade template (for MCQ) ready.
- Quality control: faculty reviews generated paper → approves (`status = approved`) → publish (`status = published`) → auto-create `CoachExam` row linking to this `CoachAiPaper`.
- LLM cost metering: `llmTokenCount` + `llmCostInr` logged to `AiActionLog`; per-tenant budget checked via `CopilotTenantBudget` — over budget blocks generation.
- **Acceptance criteria**: (a) Generation pipeline completes within 30 seconds for 100-question paper; (b) Topic-wise question count matches weightage ±1; (c) Difficulty distribution within ±5%; (d) LLM cost metered + budget-enforced; (e) Faculty approval gate before publish.

### 3.15 AI Doubt-Solving Chat (24x7, via WhatsApp + in-app, uses LLM with subject textbook knowledge)
- `CoachDoubt` model: `studentId` / `parentPhone` (initiator), `subject`, `question` (text + image via `whatsapp-media.ts`), `askedAt`, `aiAnswer` (Phase 3 — LLM-generated), `aiConfidence` (0-1), `aiCitation` (KnowledgeDocument chunks cited), `facultyId` (assigned), `facultyReply`, `facultyReplyAt`, `status` (asked / ai_answered / faculty_assigned / faculty_replied / resolved / escalated), `channel` (whatsapp / portal / in_class), `conversationJson` (multi-turn if followup questions).
- 24x7: student raises doubt at 11 PM via WhatsApp → `whatsapp-channel-adapter.ts` receives → `CoachDoubt` row created with `status = asked` → AI doubt-solver pipeline:
  1. Classify subject + topic via LLM.
  2. RAG retrieve top-5 chunks from `KnowledgeDocument` (textbook PDFs uploaded by institute) via `DocumentChunk` BM25 + embedding similarity (existing RAG infrastructure).
  3. Generate answer via Z.AI LLM with retrieved chunks as context — "Answer the question using the following textbook excerpts: {chunks}. Question: {question}. Answer:".
  4. Compute `aiConfidence` (LLM-judge self-assessment or via `llm-judge.ts`).
  5. If `aiConfidence ≥ 0.7`, auto-send to student via WhatsApp (`status = ai_answered`) + assign faculty for review.
  6. If `aiConfidence < 0.7`, escalate to subject faculty (`status = faculty_assigned`) — "AI unsure — please reply" — faculty gets WhatsApp notification + dashboard task.
- Faculty escalation: faculty replies within SLA (default 4 hours) — `status = faculty_replied`; if no reply within 24 hours, escalate to owner via `AiActionProposal`.
- Multi-turn: student follow-up questions append to `conversationJson`; AI context maintained for 24 hours.
- In-app portal: parent portal "Ask Doubt" tab → same pipeline.
- **Acceptance criteria**: (a) Doubt acknowledged within 5 seconds of WhatsApp receive; (b) AI answer (if confident) within 30 seconds; (c) Faculty escalation if AI unsure; (d) SLA tracked + auto-escalated to owner if missed; (e) Multi-turn context maintained for 24 hours.

### 3.16 AI Performance Insights (weak topics per student, remedial DPP recommendation, parent narrative)
- `CoachAiAnalysis` model: `studentId`, `analysisType` (per_exam / weekly / monthly / term), `analysisPeriodJson` (e.g. `{examId}` or `{fromDate, toDate}`), `subjectWiseScoreJson` (subject → marks), `topicWiseScoreJson` (subject + topic → marks), `weakTopicsJson` (array of `{subject, topic, scorePercent, recommendedDppIds}`), `strongTopicsJson`, `predictedRankNextMock`, `parentNarrative` (AI-generated 2-3 sentence summary — "Aarav scored 78% in Mock 6. Strong in Mechanics (92%) but weak in Calculus (32%). Recommend DPP #14 (Calculus — Limits) and DPP #17 (Calculus — Derivatives)."), `generatedAt`, `sentToParentAt` (when WhatsApp'd).
- Per-exam analysis: on `CoachAttempt.status = published`, auto-generate `CoachAiAnalysis` per student for that exam — `analysisType = per_exam`.
- Weekly analysis: scheduled job every Monday 9 AM — for each active student, aggregate last-week attempts + attendance + DPP performance → `analysisType = weekly`.
- Parent narrative: AI-generated via Z.AI LLM — prompt: "Generate a 2-3 sentence parent-friendly narrative for {studentName} based on this week's performance: {topicWiseScoreJson}, {attendancePercent}, {predictedRankNextMock}. Tone: supportive, specific, action-oriented. Example: 'Aarav scored 78% this week, up from 65%. Strong in Mechanics. Calculus needs daily practice — DPP #14 recommended.'".
- WhatsApp to parent: on weekly analysis generation, auto-fire WhatsApp template `performance_insight` to `parentPhone` with `parentNarrative` + link to detailed dashboard.
- Remedial DPP recommendation: match `weakTopicsJson.topic` to `CoachDpp.topic` → recommend top-3 DPPs per weak topic → auto-assign to student's dashboard "Recommended DPPs" widget.
- **Acceptance criteria**: (a) Per-exam analysis within 30 seconds of attempt publish; (b) Weekly analysis auto-generated Monday 9 AM; (c) Parent narrative AI-generated within 10 seconds; (d) WhatsApp to parent within 1 hour of analysis; (e) Recommended DPPs auto-assigned.

### 3.17 AI Timetable Substitution (when teacher on leave, auto-assign substitute)
- `CoachAiTimetableSubstitution` model: `timetableSlotId`, `originalFacultyId`, `substituteFacultyId` (AI-proposed), `leaveRequestId` (link to `CoachLeaveRequest`), `aiProposalJson` (top-3 substitute candidates with reasons — "Prof. Suresh Iyer — same subject (Physics) — available — rating 4.8 — 23 classes taken this term"), `status` (proposed / approved / rejected), `approvedBy`, `approvedAt`.
- Trigger: on `CoachLeaveRequest.status = approved`, R7 Personal Assistant fires `coaching.substitute_faculty` tool → AI proposes top-3 substitutes from `CoachFaculty` list with same subject + availability (no clash) + rating + classes-taken-count.
- Owner approves: dashboard widget "Pending Substitutions" — owner clicks approve → auto-update `CoachTimetableSlot.facultyId` for that date → auto-create `CoachSubstitution` row → WhatsApp notify students.
- Auto-reject: if no substitute found (all faculty on leave or no same-subject faculty), auto-reject + suggest class cancellation + auto-notify students.
- **Acceptance criteria**: (a) AI proposal within 10 seconds of leave approval; (b) Top-3 substitutes with reasoning; (c) Owner approval within 1 hour (SLA-tracked); (d) Timetable auto-updated + students notified; (e) Class cancellation fallback if no substitute.

### 3.18 AI WhatsApp Fee Reminders (AI Employee R2 + R5 collaboration, personalized messages, payment link)
- Extend R2 Salesperson's `coaching.send_fee_reminder` tool with actual WhatsApp dispatch via `whatsapp-service.ts` (not just AiActionProposal creation — current state).
- Pipeline on T-0, T+3, T+7:
  1. Scheduled job (R2) queries `CoachingFeeRecord` where `status in [pending, overdue]` and `dueDate` matches T-0 / T+3 / T+7.
  2. For each, generate personalized message via LLM — "Hi {parentName}, {studentName}'s fee installment of ₹{amount} for {courseName} was due on {dueDate}. Pay now to avoid late fee of ₹100/day. Pay: {razorpayLink}. Reply 'PAY' to receive a fresh link.";
  3. Generate Razorpay payment link via `razorpay-service.ts.createPaymentLink()`.
  4. Send WhatsApp via `whatsapp-service.ts.sendTemplate()` with template `fee_reminder` + variables.
  5. Log to `ReminderDispatch` (existing model) + `BroadcastRecipient` (existing model) for audit.
  6. On payment webhook, auto-update `CoachingFeeRecord.status = paid` + `UniversalPayment.status = captured` + WhatsApp confirm to parent — "Payment of ₹{amount} received for {studentName}. Receipt: {pdfUrl}."
- R5 Marketer collaboration: on T+7 (final reminder), if still unpaid, escalate to R5 for "dunning letter" via WhatsApp template `fee_final_notice` + create `AiActionProposal` for owner — "Student {studentName} — final fee reminder sent — recommend parent meeting".
- **Acceptance criteria**: (a) T-0 / T+3 / T+7 reminders auto-fired; (b) Personalized LLM-generated message; (c) Razorpay link generated + sent; (d) Payment webhook updates fee status within 30 seconds; (e) R5 escalation on T+7.

### 3.19 White-label Branding (logo, colors, app name, custom domain)
- `CoachWhiteLabelSetting` model: `tenantId` (one per tenant — unique), `appName` (e.g. "Meera's Academy" instead of "MindStack"), `logoUrl` (uploaded), `primaryColor` (hex), `secondaryColor`, `accentColor`, `customDomain` (e.g. `app.meerasacademy.com`), `domainVerifiedAt`, `faviconUrl`, `emailFromName`, `emailFromAddress`, `whatsappBusinessDisplayName`, `parentPortalSubdomain` (e.g. `parents.meerasacademy.com`), `isActive` (Boolean).
- Logo + colors: applied to (a) coaching dashboard tab, (b) parent portal, (c) report card PDF header, (d) fee invoice PDF header, (e) WhatsApp templates (where applicable — limited by WhatsApp Business template rules).
- Custom domain: via Next.js rewrites in `next.config.ts` — `customDomain` → coaching dashboard; `parents.customDomain` → parent portal; CNAME DNS verification on save → `domainVerifiedAt` stamp.
- App name: replaces "MindStack" in dashboard header + parent portal header + PDF footer + WhatsApp template signature.
- Email + WhatsApp: `emailFromName` + `emailFromAddress` applied to outbound emails (R5/R6 broadcasts, R2 fee reminders); `whatsappBusinessDisplayName` shown in WhatsApp Business profile.
- **Acceptance criteria**: (a) White-label settings applied within 10 seconds of save; (b) Custom domain DNS verified within 24 hours; (c) Logo + colors reflected in dashboard + portal + PDFs; (d) App name replaces "MindStack" everywhere; (e) Custom domain via Next.js rewrites works in production.

### 3.20 Per-action ROI Tracking for Coaching AI Employees (already wired at the platform level — surface coaching-specific metrics)
- Platform-level wiring already exists: `AiActionProposal` + `AiActionLog` + `CopilotTenantBudget` + `coach-roi-tab.tsx` widget.
- Coaching-specific filters: filter `AiActionLog` by `roleId in [R1, R2, R3, R5, R6, R7]` AND `tagsJson.industry = "coaching"` (set when action is initiated from coaching context).
- Coaching-specific metrics:
  - **Fee collected by AI reminders** (R2) — sum of `CoachingFeeRecord.amount` where `status = paid` AND `paymentInitiatedBy = "ai_reminder"` (set via WhatsApp template variable → webhook tracks origin) — ₹ saved vs manual followup call cost (₹50/call × conversion rate).
  - **Attendance alerts sent by AI** (R3) — count of `CoachAttendanceAlert` rows where `alertSource = "ai"` — ₹ saved vs manual phone call to parent (₹10/call).
  - **Exams generated by AI** (R5/R6 via `coaching.ai_generate_paper`) — count of `CoachAiPaper` rows — ₹ saved vs faculty time (₹1,250/hour × 4 hours/exam = ₹5,000/exam).
  - **Doubts resolved by AI** (R7 via `coaching.ai_answer_doubt`) — count of `CoachDoubt` rows where `status = ai_answered` — ₹ saved vs faculty time (₹500/doubt × 4 doubts/day × 250 working days = ₹5L/year per faculty).
  - **Report cards generated by AI** (R6) — count of `CoachReportCard` rows where `aiGeneratedNarrative IS NOT NULL` — ₹ saved vs faculty time (₹200/card × 1,200 students × 4 terms = ₹9.6L/year).
  - **Substitutions assigned by AI** (R7) — count of `CoachAiTimetableSubstitution` rows where `status = approved` — ₹ saved vs manual coordination (₹200/substitution).
- Dashboard widget: `coach-roi-tab.tsx` — line chart (monthly AI savings), bar chart (per-role AI savings), top-5 AI actions by ROI, total AI cost (LLM + WhatsApp + Razorpay) vs total savings → net ROI multiple.
- **Acceptance criteria**: (a) Coaching-specific filters applied; (b) 6 coaching-specific metrics computed; (c) Dashboard widget refreshes daily; (d) ROI multiple displayed (e.g. "AI saved ₹4.2L this month, cost ₹15K → 28x ROI"); (e) Export to CSV for owner reporting.

---

## 4. Technical Architecture

### 4.1 Prisma Models — NEW only (17 models prefixed `Coach*`)

The existing 4 `Coaching*` models (`CoachingBatch`, `CoachingStudent`, `CoachingFeeRecord`, `CoachingAttendance`) remain unchanged (with minor additive extensions — see §4.2). The new 17 `Coach*` models are spread across 4 phases:

**Phase 1 — Academic Core (10 models):**

```prisma
// ─── Coaching ERP Phase 1: Academic Core models ────────────────────────────

model CoachExam {
  id                String   @id @default(cuid())
  tenantId          String
  batchId           String
  testSeriesId      String?  // optional link to CoachTestSeries
  name              String   // "Mock Test 4 - Physics"
  subject           String   // Physics|Chemistry|Maths|Biology|English|GK
  examDate          DateTime
  totalMarks        Float    @default(100)
  durationMinutes   Int      @default(180)
  passPercentage    Float    @default(35)
  negativeMarkPerWrong Float @default(0)
  questionPaperJson String   // JSON: [{questionId, marks, negativeMarks}]
  answerKeyJson     String?  // JSON: released after exam
  status            String   @default("draft") // draft|scheduled|live|completed|results_published
  createdBy         String?  // userId
  aiPaperId         String?  // link to CoachAiPaper if AI-generated (Phase 3)
  createdAt         DateTime @default(now())
  updatedAt         DateTime @updatedAt
  tenant            Tenant   @relation("TenantCoachExams", fields: [tenantId], references: [id], onDelete: Cascade)
  batch             CoachingBatch @relation(fields: [batchId], references: [id], onDelete: Cascade)
  attempts          CoachAttempt[]
  reportCards       CoachReportCard[]
  aiAnalysis        CoachAiAnalysis[]
  @@index([tenantId])
  @@index([batchId, examDate])
  @@index([status])
}

model CoachTestSeries {
  id                String   @id @default(cuid())
  tenantId          String
  name              String   // "JEE Main 2026 Mock Test Series"
  courseName        String   // JEE Main|NEET|CET
  description       String?
  totalExams        Int      @default(30)
  enrolledStudentIds String? // JSON: array of CoachingStudent IDs
  startDate         DateTime
  endDate           DateTime
  price             Float    @default(0)
  status            String   @default("active") // active|completed|archived
  createdAt         DateTime @default(now())
  updatedAt         DateTime @updatedAt
  tenant            Tenant   @relation("TenantCoachTestSeries", fields: [tenantId], references: [id], onDelete: Cascade)
  exams             CoachExam[]
  @@index([tenantId, courseName])
  @@index([status])
}

model CoachDpp {
  id                String   @id @default(cuid())
  tenantId          String
  batchId           String
  subject           String
  topic             String   // e.g. "Calculus - Limits"
  name              String   // "DPP #14 - Calculus - Limits"
  scheduledDate     DateTime
  questionsJson     String   // JSON: [{questionId, marks}]
  durationMinutes   Int      @default(30)
  timerEnabled      Boolean  @default(true)
  submissionDeadline DateTime
  gradingMode       String   @default("auto") // auto|manual|mixed
  status            String   @default("scheduled") // scheduled|live|completed|graded
  createdAt         DateTime @default(now())
  updatedAt         DateTime @updatedAt
  tenant            Tenant   @relation("TenantCoachDpps", fields: [tenantId], references: [id], onDelete: Cascade)
  batch             CoachingBatch @relation(fields: [batchId], references: [id], onDelete: Cascade)
  attempts          CoachAttempt[]
  @@index([tenantId, batchId, scheduledDate])
  @@index([subject, topic])
}

model CoachMockTest {
  id                String   @id @default(cuid())
  tenantId          String
  examId            String   // 1-to-1 with CoachExam (subset of exams that are mock tests)
  isFullSyllabus    Boolean  @default(true)
  simulatedExamPattern String? // JEE_MAIN|NEET|CET
  rankGeneratedAt  DateTime?
  createdAt         DateTime @default(now())
  tenant            Tenant   @relation("TenantCoachMockTests", fields: [tenantId], references: [id], onDelete: Cascade)
  exam              CoachExam @relation(fields: [examId], references: [id], onDelete: Cascade)
  @@index([tenantId])
}

model CoachQuestion {
  id                String   @id @default(cuid())
  tenantId          String
  subject           String
  topic             String
  difficulty        String   @default("medium") // easy|medium|hard
  questionType      String   // mcq_single|mcq_multiple|subjective|numerical|assertion_reason|match_the_following
  questionText      String
  optionsJson       String?  // JSON: for MCQ [{key, text}]
  correctAnswerJson String?  // JSON: answer key
  solutionText      String?
  marks             Float    @default(4)
  negativeMarks     Float    @default(0)
  tagsJson          String?  // JSON: array of topic tags
  sourceTextbook    String?
  sourceChapter     String?
  createdBy         String?  // userId
  aiGenerated      Boolean   @default(false)
  createdAt         DateTime @default(now())
  updatedAt         DateTime @updatedAt
  tenant            Tenant   @relation("TenantCoachQuestions", fields: [tenantId], references: [id], onDelete: Cascade)
  @@index([tenantId, subject, topic])
  @@index([difficulty])
  @@index([aiGenerated])
}

model CoachAttempt {
  id                String   @id @default(cuid())
  tenantId          String
  examId            String?
  dppId             String?
  mockTestId        String?
  studentId         String
  startedAt         DateTime @default(now())
  submittedAt       DateTime?
  answersJson       String   // JSON: [{questionId, answerText, timeSpentSeconds}]
  autoGradedMarks   Float    @default(0)
  manualGradedMarks Float    @default(0)
  totalMarks        Float    @default(0)
  rank              Int?
  percentile        Float?
  status            String   @default("in_progress") // in_progress|submitted|graded|needs_manual_grading|published
  gradedBy          String?  // userId
  gradedAt          DateTime?
  createdAt         DateTime @default(now())
  updatedAt         DateTime @updatedAt
  tenant            Tenant   @relation("TenantCoachAttempts", fields: [tenantId], references: [id], onDelete: Cascade)
  exam              CoachExam? @relation(fields: [examId], references: [id], onDelete: SetNull)
  dpp               CoachDpp?  @relation(fields: [dppId], references: [id], onDelete: SetNull)
  student           CoachingStudent @relation(fields: [studentId], references: [id], onDelete: Cascade)
  @@index([tenantId, studentId])
  @@index([examId, rank])
  @@index([status])
}

model CoachReportCard {
  id                String   @id @default(cuid())
  tenantId          String
  studentId         String
  academicYear      String   // "2025-26"
  term              String   // Q1|Q2|Q3|Q4|Final
  examIdsJson       String   // JSON: array of CoachExam IDs included
  subjectWiseMarksJson String // JSON: subject → {marks, maxMarks, percentage, rank}
  totalMarks        Float
  totalMaxMarks     Float
  percentage        Float
  classRank         Int?
  batchRank         Int?
  percentile        Float?
  attendancePercent Float?
  teacherRemarks    String?
  aiGeneratedNarrative String? // Phase 3 — AI summary
  pdfUrl            String?
  generatedAt       DateTime @default(now())
  publishedAt       DateTime?
  status            String   @default("draft") // draft|published
  tenant            Tenant   @relation("TenantCoachReportCards", fields: [tenantId], references: [id], onDelete: Cascade)
  student           CoachingStudent @relation(fields: [studentId], references: [id], onDelete: Cascade)
  @@index([tenantId, studentId])
  @@index([academicYear, term])
  @@index([status])
}

model CoachPerformanceAnalytics {
  id                String   @id @default(cuid())
  tenantId          String
  studentId         String
  analysisType      String   // per_exam|weekly|monthly|term
  analysisPeriodJson String   // JSON: {examId} or {fromDate, toDate}
  subjectWiseScoreJson String // JSON: subject → marks
  topicWiseScoreJson String  // JSON: subject+topic → marks
  weakTopicsJson    String?   // JSON: array of {subject, topic, scorePercent, recommendedDppIds}
  strongTopicsJson  String?
  predictedRankNextMock Int?
  parentNarrative   String?  // Phase 3 — AI narrative
  generatedAt       DateTime @default(now())
  sentToParentAt    DateTime?
  tenant            Tenant   @relation("TenantCoachPerfAnalytics", fields: [tenantId], references: [id], onDelete: Cascade)
  student           CoachingStudent @relation(fields: [studentId], references: [id], onDelete: Cascade)
  @@index([tenantId, studentId])
  @@index([analysisType, generatedAt])
}

model CoachLeaderboard {
  id                String   @id @default(cuid())
  tenantId          String
  scope             String   // batch|course|all_batches
  scopeId           String?  // batchId or courseName (null for all_batches)
  period            String   // weekly|monthly|term|all_time
  periodStart       DateTime
  periodEnd          DateTime
  rankingsJson      String   // JSON: [{studentId, rank, totalMarks, percentile}]
  updatedAt         DateTime @default(now()) @updatedAt
  tenant            Tenant   @relation("TenantCoachLeaderboards", fields: [tenantId], references: [id], onDelete: Cascade)
  @@unique([tenantId, scope, scopeId, period, periodStart])
  @@index([tenantId, scope, period])
}

model CoachScholarship {
  id                String   @id @default(cuid())
  tenantId          String
  studentId         String
  type              String   // merit|sibling|single_girl_child|financial_need|talent|early_bird
  percentage        Float    // 0-100
  validFrom         DateTime
  validTo           DateTime?
  renewalCondition  String?  // e.g. "rank < 50 in next mock"
  approvedBy        String?  // userId
  status            String   @default("active") // active|expired|revoked
  notes             String?
  createdAt         DateTime @default(now())
  updatedAt         DateTime @updatedAt
  tenant            Tenant   @relation("TenantCoachScholarships", fields: [tenantId], references: [id], onDelete: Cascade)
  student           CoachingStudent @relation(fields: [studentId], references: [id], onDelete: Cascade)
  @@index([tenantId, studentId])
  @@index([status, validTo])
}
```

**Phase 2 — Operations Core (11 models):**

```prisma
// ─── Coaching ERP Phase 2: Operations Core models ──────────────────────────

model CoachFaculty {
  id                String   @id @default(cuid())
  tenantId          String
  branchId          String?  // multi-branch
  name              String
  phone             String
  email             String?
  subjectsJson      String   // JSON: ["Physics","Chemistry"]
  batchesJson       String?  // JSON: [batchId]
  joiningDate       DateTime @default(now())
  exitDate          DateTime?
  employmentType    String   @default("full_time") // full_time|part_time|per_class|visiting
  payoutType        String   @default("monthly_salary") // monthly_salary|per_class|per_batch|per_student
  payoutAmount      Float    @default(0) // per-class ₹500, per-month ₹40000
  bankAccountJson   String?  // JSON: {accountNumber, ifsc, accountHolder}
  panNumber         String?
  rating            Float    @default(0)
  classesTaken      Int      @default(0)
  isActive          Boolean  @default(true)
  availabilityJson  String?  // JSON: per-day availability windows
  createdAt         DateTime @default(now())
  updatedAt         DateTime @updatedAt
  tenant            Tenant   @relation("TenantCoachFaculties", fields: [tenantId], references: [id], onDelete: Cascade)
  branch            CoachBranch? @relation(fields: [branchId], references: [id], onDelete: SetNull)
  classLogs         CoachFacultyClassLog[]
  payrolls          CoachPayroll[]
  leaveRequests     CoachLeaveRequest[]
  substitutions     CoachSubstitution[] @relation("SubstituteFaculty")
  originalSubstitutions CoachSubstitution[] @relation("OriginalFaculty")
  @@index([tenantId, isActive])
  @@index([branchId])
}

model CoachFacultyClassLog {
  id                String   @id @default(cuid())
  tenantId          String
  facultyId         String
  batchId           String
  subject           String
  topic             String?
  date              DateTime
  durationMinutes   Int      @default(60)
  timetableSlotId   String?
  createdAt          DateTime @default(now())
  tenant            Tenant   @relation("TenantCoachClassLogs", fields: [tenantId], references: [id], onDelete: Cascade)
  faculty           CoachFaculty @relation(fields: [facultyId], references: [id], onDelete: Cascade)
  @@index([tenantId, facultyId, date])
}

model CoachPayroll {
  id                String   @id @default(cuid())
  tenantId          String
  facultyId         String
  payPeriod         String   // "2026-01"
  payoutType        String
  payoutAmount      Float
  classesCount      Int      @default(0)
  totalPayout       Float
  deductionsJson    String?  // JSON: {pf, esi, tds} (Phase 5+)
  netPayout         Float
  status            String   @default("draft") // draft|approved|paid
  approvedBy        String?
  approvedAt        DateTime?
  paidAt            DateTime?
  universalPaymentId String? // link to UniversalPayment when paid via Razorpay X
  createdAt         DateTime @default(now())
  updatedAt         DateTime @updatedAt
  tenant            Tenant   @relation("TenantCoachPayrolls", fields: [tenantId], references: [id], onDelete: Cascade)
  faculty           CoachFaculty @relation(fields: [facultyId], references: [id], onDelete: Cascade)
  @@unique([tenantId, facultyId, payPeriod])
  @@index([status])
}

model CoachLeaveRequest {
  id                String   @id @default(cuid())
  tenantId          String
  facultyId         String
  leaveType         String   // casual|sick|earned|unpaid|sabbatical
  fromDate          DateTime
  toDate            DateTime
  reason            String?
  status            String   @default("pending") // pending|approved|rejected
  approvedBy        String?
  approvedAt        DateTime?
  substituteFacultyId String? // linked CoachFaculty
  createdAt         DateTime @default(now())
  updatedAt         DateTime @updatedAt
  tenant            Tenant   @relation("TenantCoachLeaveRequests", fields: [tenantId], references: [id], onDelete: Cascade)
  faculty           CoachFaculty @relation(fields: [facultyId], references: [id], onDelete: Cascade)
  substitute        CoachFaculty? @relation("SubstituteInLeave", fields: [substituteFacultyId], references: [id], onDelete: SetNull)
  substitutions     CoachSubstitution[]
  @@index([tenantId, facultyId, status])
  @@index([fromDate, toDate])
}

model CoachSubstitution {
  id                String   @id @default(cuid())
  tenantId          String
  leaveRequestId    String?
  originalFacultyId String
  substituteFacultyId String
  timetableSlotId   String?
  batchId           String
  subject           String
  date              DateTime
  reason            String?
  status            String   @default("scheduled") // scheduled|completed|cancelled
  createdAt         DateTime @default(now())
  tenant            Tenant   @relation("TenantCoachSubstitutions", fields: [tenantId], references: [id], onDelete: Cascade)
  originalFaculty   CoachFaculty @relation("OriginalFaculty", fields: [originalFacultyId], references: [id], onDelete: Cascade)
  substituteFaculty CoachFaculty @relation("SubstituteFaculty", fields: [substituteFacultyId], references: [id], onDelete: Cascade)
  leaveRequest      CoachLeaveRequest? @relation(fields: [leaveRequestId], references: [id], onDelete: SetNull)
  @@index([tenantId, date])
  @@index([originalFacultyId])
}

model CoachAdmission {
  id                String   @id @default(cuid())
  tenantId          String
  leadId            String?  // link to CoachLead if converted from lead
  studentId         String?  // link to CoachingStudent if converted
  branchId          String?
  batchId           String?
  proposedStartDate DateTime
  feeQuoted         Float
  scholarshipPercent Float   @default(0)
  finalFee          Float
  status            String   @default("initiated") // initiated|documents_pending|fee_pending|enrolled|cancelled
  documentsJson     String?  // JSON: [{type, url, verified}]
  transferHistoryJson String? // JSON: [{fromBatchId, toBatchId, date, reason}]
  createdAt         DateTime @default(now())
  updatedAt         DateTime @updatedAt
  tenant            Tenant   @relation("TenantCoachAdmissions", fields: [tenantId], references: [id], onDelete: Cascade)
  lead              CoachLead? @relation(fields: [leadId], references: [id], onDelete: SetNull)
  @@index([tenantId, status])
}

model CoachLead {
  id                String   @id @default(cuid())
  tenantId          String
  name              String
  phone             String
  email             String?
  courseInterest    String?  // JEE Main|NEET|CET
  source            String   @default("walk_in") // website|whatsapp|walk_in|referral|google_form|hoarding|pamphlet
  campaignCode      String?  // UTM
  assignedTo        String?  // userId
  status            String   @default("new") // new|contacted|visited|demo_attended|converted|lost
  followupDate      DateTime?
  followupNotesJson String?  // JSON: [{date, note, byUserId}]
  convertedStudentId String?
  createdAt         DateTime @default(now())
  updatedAt         DateTime @updatedAt
  tenant            Tenant   @relation("TenantCoachLeads", fields: [tenantId], references: [id], onDelete: Cascade)
  admission         CoachAdmission?
  @@index([tenantId, status])
  @@index([assignedTo, followupDate])
  @@index([source])
}

model CoachTimetable {
  id                String   @id @default(cuid())
  tenantId          String
  batchId           String
  academicYear      String
  effectiveFrom     DateTime
  effectiveTo       DateTime?
  status            String   @default("draft") // draft|active|archived
  createdAt         DateTime @default(now())
  updatedAt         DateTime @updatedAt
  tenant            Tenant   @relation("TenantCoachTimetables", fields: [tenantId], references: [id], onDelete: Cascade)
  batch             CoachingBatch @relation(fields: [batchId], references: [id], onDelete: Cascade)
  slots             CoachTimetableSlot[]
  @@index([tenantId, batchId])
  @@index([status])
}

model CoachTimetableSlot {
  id                String   @id @default(cuid())
  tenantId          String
  timetableId       String
  batchId           String
  facultyId         String?
  dayOfWeek         Int?     // 0=Sun, 1=Mon, ..., 6=Sat (null if one-off)
  specificDate      DateTime? // for one-off slots
  startTime         String   // "07:00"
  endTime           String   // "10:00"
  subject           String
  roomId            String?  // free-text room (CoachRoom in Phase 5+)
  topic             String?
  slotType          String   @default("lecture") // lecture|lab|test|revision|doubt_session
  createdAt         DateTime @default(now())
  updatedAt         DateTime @updatedAt
  tenant            Tenant   @relation("TenantCoachTimetableSlots", fields: [tenantId], references: [id], onDelete: Cascade)
  timetable         CoachTimetable @relation(fields: [timetableId], references: [id], onDelete: Cascade)
  faculty           CoachFaculty? @relation("FacultyTimetableSlots", fields: [facultyId], references: [id], onDelete: SetNull)
  substitutions     CoachSubstitution[]
  @@index([tenantId, batchId, dayOfWeek])
  @@index([facultyId, dayOfWeek])
  @@index([specificDate])
}

model CoachBranch {
  id                String   @id @default(cuid())
  tenantId          String
  name              String
  address           String?
  city              String?
  state             String?
  phone             String?
  email             String?
  managerId         String?  // userId
  isFranchise       Boolean  @default(false)
  franchiseOwnerName String?
  franchiseOwnerPhone String?
  royaltyPercent    Float    @default(15)
  gstNumber         String?
  openedAt          DateTime @default(now())
  status            String   @default("active") // active|suspended|closed
  createdAt         DateTime @default(now())
  updatedAt         DateTime @updatedAt
  tenant            Tenant   @relation("TenantCoachBranches", fields: [tenantId], references: [id], onDelete: Cascade)
  branchUsers       CoachBranchUser[]
  faculties         CoachFaculty[]
  royalties         CoachRoyalty[]
  @@index([tenantId, status])
}

model CoachBranchUser {
  id                String   @id @default(cuid())
  tenantId          String
  branchId          String
  userId            String
  role              String   @default("staff") // branch_admin|faculty|staff
  canViewPnL        Boolean  @default(false)
  canEditFees       Boolean  @default(false)
  canEditAttendance Boolean  @default(false)
  createdAt         DateTime @default(now())
  updatedAt         DateTime @updatedAt
  tenant            Tenant   @relation("TenantCoachBranchUsers", fields: [tenantId], references: [id], onDelete: Cascade)
  branch            CoachBranch @relation(fields: [branchId], references: [id], onDelete: Cascade)
  @@unique([branchId, userId])
  @@index([userId])
}

model CoachRoyalty {
  id                String   @id @default(cuid())
  tenantId          String
  branchId          String
  payPeriod        String   // "2026-01"
  grossFeeCollection Float
  royaltyPercent   Float
  royaltyAmount    Float
  status           String   @default("draft") // draft|invoiced|paid
  invoiceId        String?  // UniversalInvoice link
  createdAt        DateTime @default(now())
  updatedAt        DateTime @updatedAt
  tenant           Tenant   @relation("TenantCoachRoyalties", fields: [tenantId], references: [id], onDelete: Cascade)
  branch           CoachBranch @relation(fields: [branchId], references: [id], onDelete: Cascade)
  @@unique([tenantId, branchId, payPeriod])
  @@index([status])
}
```

**Phase 3 — AI Edge (4 models):**

```prisma
// ─── Coaching ERP Phase 3: AI Edge models ──────────────────────────────────

model CoachAiPaper {
  id                String   @id @default(cuid())
  tenantId          String
  batchId           String
  subject           String
  examName          String
  syllabusJson      String   // JSON: [{chapter, topics[], weightagePercent}]
  difficultyDistribution String // JSON: {easy, medium, hard} percents
  questionTypeDistribution String // JSON: {mcq, subjective} percents
  totalMarks        Float
  durationMinutes   Int
  questionCount     Int
  generatedQuestionsJson String // JSON: array of CoachQuestion IDs
  answerKeyJson     String?
  status            String   @default("draft") // draft|generated|approved|published
  generatedBy       String?  // AI tool slug
  approvedBy        String?  // userId
  examId            String?  // link to CoachExam after publish
  llmModelUsed      String?
  llmTokenCount     Int      @default(0)
  llmCostInr        Float    @default(0)
  createdAt         DateTime @default(now())
  updatedAt         DateTime @updatedAt
  tenant            Tenant   @relation("TenantCoachAiPapers", fields: [tenantId], references: [id], onDelete: Cascade)
  @@index([tenantId, status])
}

model CoachAiAnalysis {
  id                String   @id @default(cuid())
  tenantId          String
  studentId         String
  analysisType      String   // per_exam|weekly|monthly|term
  analysisPeriodJson String
  subjectWiseScoreJson String
  topicWiseScoreJson String
  weakTopicsJson    String?
  strongTopicsJson  String?
  predictedRankNextMock Int?
  parentNarrative   String?
  examId            String?  // for per_exam analysis
  generatedAt      DateTime @default(now())
  sentToParentAt    DateTime?
  tenant            Tenant   @relation("TenantCoachAiAnalysis", fields: [tenantId], references: [id], onDelete: Cascade)
  student           CoachingStudent @relation("StudentAiAnalysis", fields: [studentId], references: [id], onDelete: Cascade)
  exam              CoachExam? @relation(fields: [examId], references: [id], onDelete: SetNull)
  @@index([tenantId, studentId, analysisType])
}

model CoachDoubt {
  id                String   @id @default(cuid())
  tenantId          String
  studentId         String?
  parentPhone       String?
  subject           String
  question          String
  questionImageUrl  String?
  askedAt           DateTime @default(now())
  aiAnswer          String?
  aiConfidence      Float?
  aiCitationJson    String?  // JSON: array of DocumentChunk IDs cited
  facultyId         String?
  facultyReply      String?
  facultyReplyAt    DateTime?
  status            String   @default("asked") // asked|ai_answered|faculty_assigned|faculty_replied|resolved|escalated
  channel           String   @default("whatsapp") // whatsapp|portal|in_class
  conversationJson  String?  // JSON: multi-turn messages
  createdAt         DateTime @default(now())
  updatedAt         DateTime @updatedAt
  tenant            Tenant   @relation("TenantCoachDoubts", fields: [tenantId], references: [id], onDelete: Cascade)
  student           CoachingStudent? @relation("StudentDoubts", fields: [studentId], references: [id], onDelete: SetNull)
  @@index([tenantId, status, askedAt])
  @@index([facultyId, status])
}

model CoachParentOtp {
  id                String   @id @default(cuid())
  tenantId          String
  parentPhone      String
  otpCode          String   // 6-digit
  otpHash          String   // hashed
  expiresAt        DateTime
  attemptCount     Int      @default(0)
  studentId        String?  // linked student (for JWT scope)
  verifiedAt       DateTime?
  createdAt        DateTime @default(now())
  tenant            Tenant   @relation("TenantCoachParentOtps", fields: [tenantId], references: [id], onDelete: Cascade)
  @@index([tenantId, parentPhone, expiresAt])
  @@index([createdAt])
}
```

**Phase 4 — Moat + Scale (5 models):**

```prisma
// ─── Coaching ERP Phase 4: Moat + Scale models ─────────────────────────────

model CoachVideo {
  id                String   @id @default(cuid())
  tenantId          String
  title             String
  description       String?
  batchIdsJson      String   // JSON: [batchId] or [] for all
  subject           String?
  chapter           String?
  topic             String?
  videoUrl          String   // S3-compatible URL
  thumbnailUrl      String?
  durationSeconds   Int      @default(0)
  fileSizeBytes     Int      @default(0)
  uploadedBy        String?  // userId
  transcodedJson    String?  // JSON: [{resolution, url}]
  status            String   @default("uploading") // uploading|processing|ready|failed
  viewCount         Int      @default(0)
  likesCount        Int      @default(0)
  isDownloadable    Boolean  @default(false)
  createdAt         DateTime @default(now())
  updatedAt         DateTime @updatedAt
  tenant            Tenant   @relation("TenantCoachVideos", fields: [tenantId], references: [id], onDelete: Cascade)
  views             CoachVideoView[]
  @@index([tenantId, status])
  @@index([subject, chapter])
}

model CoachVideoView {
  id                String   @id @default(cuid())
  tenantId          String
  videoId           String
  studentId         String
  startedAt         DateTime @default(now())
  watchedSeconds   Int      @default(0)
  lastPosition      Int      @default(0) // resume point
  completedAt       DateTime?
  tenant            Tenant   @relation("TenantCoachVideoViews", fields: [tenantId], references: [id], onDelete: Cascade)
  video             CoachVideo @relation(fields: [videoId], references: [id], onDelete: Cascade)
  student          CoachingStudent @relation("StudentVideoViews", fields: [studentId], references: [id], onDelete: Cascade)
  @@unique([videoId, studentId])
  @@index([studentId, startedAt])
}

model CoachLiveClass {
  id                String   @id @default(cuid())
  tenantId          String
  batchId           String
  facultyId         String?
  title             String
  subject           String
  scheduledStartAt  DateTime
  scheduledEndAt    DateTime
  jitsiRoomName     String
  jitsiModeratorJwt String?
  jitsiStudentJwt   String?
  recordingEnabled  Boolean  @default(true)
  recordingUrl      String?
  attendanceJson    String?  // JSON: [{participantId, joinedAt, leftAt, durationSeconds}]
  chatTranscriptJson String?
  status            String   @default("scheduled") // scheduled|live|completed|cancelled
  createdAt         DateTime @default(now())
  updatedAt         DateTime @updatedAt
  tenant            Tenant   @relation("TenantCoachLiveClasses", fields: [tenantId], references: [id], onDelete: Cascade)
  batch             CoachingBatch @relation("BatchLiveClasses", fields: [batchId], references: [id], onDelete: Cascade)
  faculty           CoachFaculty? @relation("FacultyLiveClasses", fields: [facultyId], references: [id], onDelete: SetNull)
  @@index([tenantId, batchId, scheduledStartAt])
  @@index([status])
}

model CoachWhiteLabelSetting {
  id                String   @id @default(cuid())
  tenantId          String   @unique
  appName           String
  logoUrl           String?
  primaryColor      String   @default("#145A32")
  secondaryColor    String   @default("#0F4226")
  accentColor       String   @default("#F59E0B")
  customDomain      String?
  domainVerifiedAt  DateTime?
  faviconUrl        String?
  emailFromName     String?
  emailFromAddress  String?
  whatsappBusinessDisplayName String?
  parentPortalSubdomain String?
  isActive          Boolean  @default(true)
  createdAt         DateTime @default(now())
  updatedAt         DateTime @updatedAt
  tenant            Tenant   @relation("TenantCoachWhiteLabel", fields: [tenantId], references: [id], onDelete: Cascade)
}

model CoachAiTimetableSubstitution {
  id                String   @id @default(cuid())
  tenantId          String
  timetableSlotId   String?
  originalFacultyId String
  substituteFacultyId String?
  leaveRequestId    String?
  aiProposalJson    String?  // JSON: top-3 candidates
  status            String   @default("proposed") // proposed|approved|rejected
  approvedBy        String?
  approvedAt        DateTime?
  createdAt         DateTime @default(now())
  updatedAt         DateTime @updatedAt
  tenant            Tenant   @relation("TenantCoachAiSubstitutions", fields: [tenantId], references: [id], onDelete: Cascade)
  originalFaculty   CoachFaculty @relation("OriginalFacultyAiSub", fields: [originalFacultyId], references: [id], onDelete: Cascade)
  substituteFaculty CoachFaculty? @relation("SubstituteFacultyAiSub", fields: [substituteFacultyId], references: [id], onDelete: SetNull)
  leaveRequest      CoachLeaveRequest? @relation(fields: [leaveRequestId], references: [id], onDelete: SetNull)
  @@index([tenantId, status])
}
```

### 4.2 Extensions to existing `Coaching*` models (additive only — no destructive changes)

```prisma
// ─── Extensions to CoachingBatch ────────────────────────────────────────────
// (additive fields only — no removal of existing fields)
model CoachingBatch {
  // ... existing fields preserved ...
  branchId            String?  // multi-branch link (Phase 2)
  academicYear        String?  // "2025-26"
  waitlistCapacity    Int      @default(10)
  promotionBatchId    String?  // next batch at session-end
  // New relations:
  branch              CoachBranch?     @relation(fields: [branchId], references: [id], onDelete: SetNull)
  promotionBatch      CoachingBatch?  @relation("PromotionBatch", fields: [promotionBatchId], references: [id], onDelete: SetNull)
  exams               CoachExam[]
  dpps                CoachDpp[]
  timetables          CoachTimetable[]
  timetableSlots      CoachTimetableSlot[]
  liveClasses         CoachLiveClass[]
  // Existing relations preserved:
  // tenant, students, attendance
}

// ─── Extensions to CoachingStudent ──────────────────────────────────────────
model CoachingStudent {
  // ... existing fields preserved ...
  parentOtpHash       String?
  parentOtpExpiresAt  DateTime?
  secondaryParentPhone String?
  siblingsJson        String?  // JSON: [studentId] — sibling discount auto-applied
  branchId            String?  // multi-branch
  // New relations:
  branch              CoachBranch?         @relation("StudentBranch", fields: [branchId], references: [id], onDelete: SetNull)
  attempts            CoachAttempt[]
  reportCards         CoachReportCard[]
  performanceAnalytics CoachPerformanceAnalytics[]
  scholarships        CoachScholarship[]
  doubts              CoachDoubt[]
  aiAnalysis          CoachAiAnalysis[]
  videoViews          CoachVideoView[]
}

// ─── Extensions to CoachingFeeRecord ─────────────────────────────────────────
model CoachingFeeRecord {
  // ... existing fields preserved ...
  invoiceId           String?  // UniversalInvoice link for GST
  scholarshipId       String?  // CoachScholarship link
  refundOf            String?  // original fee ID if this is a refund credit
  lateFeeAmount       Float    @default(0)
  gstRate             Float    @default(0)  // 0 for tuition exempt, 18 for exam/material
  gstAmount           Float    @default(0)
  scholarshipAmount   Float    @default(0)
  razorpayPaymentId   String?  // Razorpay payment link ID
  paymentInitiatedBy  String?  // "ai_reminder" | "manual" | "parent_portal"
  // New relations:
  invoice             UniversalInvoice?    @relation("InvoiceCoachFees", fields: [invoiceId], references: [id], onDelete: SetNull)
  scholarship         CoachScholarship?    @relation("FeeScholarship", fields: [scholarshipId], references: [id], onDelete: SetNull)
}
```

### 4.3 Reverse relations on `Tenant` (additive only)

```prisma
model Tenant {
  // ... existing relations preserved (coachingBatches, coachingStudents, coachingFeeRecords, coachingAttendance) ...
  coachExams              CoachExam[]              @relation("TenantCoachExams")
  coachTestSeries         CoachTestSeries[]       @relation("TenantCoachTestSeries")
  coachDpps               CoachDpp[]              @relation("TenantCoachDpps")
  coachMockTests         CoachMockTest[]         @relation("TenantCoachMockTests")
  coachQuestions          CoachQuestion[]         @relation("TenantCoachQuestions")
  coachAttempts          CoachAttempt[]          @relation("TenantCoachAttempts")
  coachReportCards       CoachReportCard[]       @relation("TenantCoachReportCards")
  coachPerfAnalytics     CoachPerformanceAnalytics[] @relation("TenantCoachPerfAnalytics")
  coachLeaderboards      CoachLeaderboard[]      @relation("TenantCoachLeaderboards")
  coachScholarships      CoachScholarship[]      @relation("TenantCoachScholarships")
  coachFaculties         CoachFaculty[]          @relation("TenantCoachFaculties")
  coachClassLogs         CoachFacultyClassLog[]  @relation("TenantCoachClassLogs")
  coachPayrolls          CoachPayroll[]          @relation("TenantCoachPayrolls")
  coachLeaveRequests     CoachLeaveRequest[]     @relation("TenantCoachLeaveRequests")
  coachSubstitutions     CoachSubstitution[]     @relation("TenantCoachSubstitutions")
  coachAdmissions        CoachAdmission[]        @relation("TenantCoachAdmissions")
  coachLeads             CoachLead[]             @relation("TenantCoachLeads")
  coachTimetables        CoachTimetable[]        @relation("TenantCoachTimetables")
  coachTimetableSlots    CoachTimetableSlot[]    @relation("TenantCoachTimetableSlots")
  coachBranches          CoachBranch[]           @relation("TenantCoachBranches")
  coachBranchUsers       CoachBranchUser[]       @relation("TenantCoachBranchUsers")
  coachRoyalties         CoachRoyalty[]          @relation("TenantCoachRoyalties")
  coachAiPapers          CoachAiPaper[]          @relation("TenantCoachAiPapers")
  coachAiAnalysis        CoachAiAnalysis[]       @relation("TenantCoachAiAnalysis")
  coachDoubts            CoachDoubt[]            @relation("TenantCoachDoubts")
  coachParentOtps        CoachParentOtp[]        @relation("TenantCoachParentOtps")
  coachVideos            CoachVideo[]            @relation("TenantCoachVideos")
  coachVideoViews        CoachVideoView[]        @relation("TenantCoachVideoViews")
  coachLiveClasses       CoachLiveClass[]        @relation("TenantCoachLiveClasses")
  coachWhiteLabel        CoachWhiteLabelSetting? @relation("TenantCoachWhiteLabel")
  coachAiSubstitutions   CoachAiTimetableSubstitution[] @relation("TenantCoachAiSubstitutions")
}
```

### 4.4 API Routes — list every new route under `/api/v1/coaching/`

Routes grouped by phase. Existing routes (`/batches`, `/batches/[id]`, `/students`, `/students/[id]`, `/fees`, `/fees/[id]`, `/dashboard`) remain unchanged — new routes are additive.

**Phase 1 — Academic Core (~35 routes):**

| Method | Path | Description |
|---|---|---|
| GET | `/api/v1/coaching/attendance` | List attendance (filter: studentId, batchId, date, status) |
| POST | `/api/v1/coaching/attendance` | Mark attendance (single or bulk) |
| GET | `/api/v1/coaching/attendance/[id]` | Get single attendance record |
| PATCH | `/api/v1/coaching/attendance/[id]` | Update attendance status / notes |
| DELETE | `/api/v1/coaching/attendance/[id]` | Delete attendance record |
| POST | `/api/v1/coaching/attendance/bulk` | Bulk mark attendance (full batch) |
| GET | `/api/v1/coaching/attendance/report` | Attendance report (per-student per-month %) |
| GET | `/api/v1/coaching/exams` | List exams (filter: batchId, subject, status, dateRange) |
| POST | `/api/v1/coaching/exams` | Create exam (with question paper) |
| GET | `/api/v1/coaching/exams/[id]` | Get exam with question paper + answer key |
| PATCH | `/api/v1/coaching/exams/[id]` | Update exam (draft only) |
| DELETE | `/api/v1/coaching/exams/[id]` | Delete exam (draft only) |
| POST | `/api/v1/coaching/exams/[id]/publish` | Publish exam (status: scheduled → live on examDate) |
| POST | `/api/v1/coaching/exams/[id]/generate-ranking` | Generate rank + percentile for all attempts |
| GET | `/api/v1/coaching/test-series` | List test series |
| POST | `/api/v1/coaching/test-series` | Create test series |
| GET | `/api/v1/coaching/test-series/[id]` | Get test series with exams + enrolled students |
| PATCH | `/api/v1/coaching/test-series/[id]` | Update test series |
| DELETE | `/api/v1/coaching/test-series/[id]` | Delete test series |
| GET | `/api/v1/coaching/dpps` | List DPPs (filter: batchId, subject, topic, dateRange) |
| POST | `/api/v1/coaching/dpps` | Create DPP |
| GET | `/api/v1/coaching/dpps/[id]` | Get DPP with questions |
| PATCH | `/api/v1/coaching/dpps/[id]` | Update DPP |
| DELETE | `/api/v1/coaching/dpps/[id]` | Delete DPP |
| GET | `/api/v1/coaching/mock-tests` | List mock tests |
| POST | `/api/v1/coaching/mock-tests` | Create mock test (links to CoachExam with isMock=true) |
| GET | `/api/v1/coaching/questions` | List questions (filter: subject, topic, difficulty, aiGenerated) |
| POST | `/api/v1/coaching/questions` | Create question (manually) |
| GET | `/api/v1/coaching/questions/[id]` | Get question |
| PATCH | `/api/v1/coaching/questions/[id]` | Update question |
| DELETE | `/api/v1/coaching/questions/[id]` | Delete question |
| POST | `/api/v1/coaching/questions/import` | Bulk import questions from CSV/JSON |
| GET | `/api/v1/coaching/attempts` | List attempts (filter: examId, dppId, studentId, status) |
| POST | `/api/v1/coaching/attempts` | Create attempt (start exam/DPP) |
| GET | `/api/v1/coaching/attempts/[id]` | Get attempt with answers + auto/manual marks |
| PATCH | `/api/v1/coaching/attempts/[id]` | Update attempt (submit answers) |
| POST | `/api/v1/coaching/attempts/[id]/submit` | Submit attempt (lock answers) |
| POST | `/api/v1/coaching/attempts/[id]/auto-grade` | Auto-grade MCQ answers |
| POST | `/api/v1/coaching/attempts/[id]/manual-grade` | Faculty manual grade subjective answers |
| POST | `/api/v1/coaching/attempts/[id]/publish` | Publish attempt (visible to student + parent) |
| GET | `/api/v1/coaching/report-cards` | List report cards (filter: studentId, academicYear, term) |
| POST | `/api/v1/coaching/report-cards` | Generate report card (aggregates exams for term) |
| GET | `/api/v1/coaching/report-cards/[id]` | Get report card with PDF URL |
| POST | `/api/v1/coaching/report-cards/[id]/publish` | Publish report card (WhatsApp PDF to parent) |
| GET | `/api/v1/coaching/performance` | Performance analytics (per-student trends) |
| GET | `/api/v1/coaching/performance/student/[studentId]` | Per-student subject-wise + topic-wise trends |
| GET | `/api/v1/coaching/leaderboard` | Leaderboard (filter: scope=batch\|course\|all_batches, period=weekly\|monthly\|term\|all_time) |
| POST | `/api/v1/coaching/leaderboard/refresh` | Refresh leaderboard (cron or manual) |
| GET | `/api/v1/coaching/scholarships` | List scholarships (filter: studentId, type, status) |
| POST | `/api/v1/coaching/scholarships` | Create scholarship |
| GET | `/api/v1/coaching/scholarships/[id]` | Get scholarship |
| PATCH | `/api/v1/coaching/scholarships/[id]` | Update scholarship |
| DELETE | `/api/v1/coaching/scholarships/[id]` | Revoke scholarship |

**Phase 2 — Operations Core (~40 routes):**

| Method | Path | Description |
|---|---|---|
| GET | `/api/v1/coaching/faculties` | List faculty (filter: branchId, subject, isActive) |
| POST | `/api/v1/coaching/faculties` | Create faculty |
| GET | `/api/v1/coaching/faculties/[id]` | Get faculty with subjects + batches + rating |
| PATCH | `/api/v1/coaching/faculties/[id]` | Update faculty |
| DELETE | `/api/v1/coaching/faculties/[id]` | Deactivate faculty (soft) |
| GET | `/api/v1/coaching/faculties/[id]/classes` | List classes taken (with date filter) |
| GET | `/api/v1/coaching/faculties/[id]/workload` | Workload (active classes this month) |
| GET | `/api/v1/coaching/payroll` | List payroll (filter: facultyId, payPeriod, status) |
| POST | `/api/v1/coaching/payroll/generate` | Generate payroll for payPeriod (all faculty) |
| GET | `/api/v1/coaching/payroll/[id]` | Get payroll |
| PATCH | `/api/v1/coaching/payroll/[id]` | Update payroll (before approval) |
| POST | `/api/v1/coaching/payroll/[id]/approve` | Approve payroll |
| POST | `/api/v1/coaching/payroll/[id]/pay` | Pay via Razorpay X (creates UniversalPayment) |
| GET | `/api/v1/coaching/leaves` | List leave requests (filter: facultyId, status, dateRange) |
| POST | `/api/v1/coaching/leaves` | Create leave request (faculty) |
| GET | `/api/v1/coaching/leaves/[id]` | Get leave request |
| POST | `/api/v1/coaching/leaves/[id]/approve` | Approve leave (admin) — triggers R7 substitution |
| POST | `/api/v1/coaching/leaves/[id]/reject` | Reject leave (admin) |
| GET | `/api/v1/coaching/substitutions` | List substitutions (filter: date, facultyId) |
| POST | `/api/v1/coaching/substitutions` | Create substitution (manual) |
| GET | `/api/v1/coaching/admissions` | List admissions (filter: status, branchId, batchId) |
| POST | `/api/v1/coaching/admissions` | Create admission (initiate enrollment flow) |
| GET | `/api/v1/coaching/admissions/[id]` | Get admission with documents + transfer history |
| PATCH | `/api/v1/coaching/admissions/[id]` | Update admission (add documents, advance status) |
| POST | `/api/v1/coaching/admissions/[id]/enroll` | Convert admission → CoachingStudent + fee records |
| GET | `/api/v1/coaching/leads` | List leads (filter: status, source, assignedTo, dateRange) |
| POST | `/api/v1/coaching/leads` | Create lead (manual or from WhatsApp) |
| GET | `/api/v1/coaching/leads/[id]` | Get lead with followup history |
| PATCH | `/api/v1/coaching/leads/[id]` | Update lead (advance status, log followup) |
| POST | `/api/v1/coaching/leads/[id]/convert` | Convert lead → admission |
| GET | `/api/v1/coaching/leads/funnel` | Funnel report (new → contacted → visited → demo → converted) |
| GET | `/api/v1/coaching/leads/conversion-stats` | Conversion % by source / by assignedTo / by courseInterest |
| GET | `/api/v1/coaching/timetables` | List timetables (filter: batchId, academicYear, status) |
| POST | `/api/v1/coaching/timetables` | Create timetable |
| GET | `/api/v1/coaching/timetables/[id]` | Get timetable with slots |
| PATCH | `/api/v1/coaching/timetables/[id]` | Update timetable |
| DELETE | `/api/v1/coaching/timetables/[id]` | Archive timetable |
| GET | `/api/v1/coaching/timetables/[id]/slots` | List slots for timetable |
| POST | `/api/v1/coaching/timetables/[id]/slots` | Add slot (with clash detection) |
| PATCH | `/api/v1/coaching/timetables/[id]/slots/[slotId]` | Update slot |
| DELETE | `/api/v1/coaching/timetables/[id]/slots/[slotId]` | Delete slot |
| POST | `/api/v1/coaching/timetables/slots/[slotId]/clash-check` | Check clash for slot (preview before save) |
| GET | `/api/v1/coaching/branches` | List branches |
| POST | `/api/v1/coaching/branches` | Create branch |
| GET | `/api/v1/coaching/branches/[id]` | Get branch with manager + users |
| PATCH | `/api/v1/coaching/branches/[id]` | Update branch |
| DELETE | `/api/v1/coaching/branches/[id]` | Suspend branch (soft) |
| GET | `/api/v1/coaching/branches/[id]/pnl` | Per-branch P&L (revenue, expenses, faculty payout, royalty) |
| GET | `/api/v1/coaching/branches/[id]/users` | List branch users |
| POST | `/api/v1/coaching/branches/[id]/users` | Add branch user |
| DELETE | `/api/v1/coaching/branches/[id]/users/[userId]` | Remove branch user |
| GET | `/api/v1/coaching/royalties` | List royalties (filter: branchId, payPeriod, status) |
| POST | `/api/v1/coaching/royalties/generate` | Generate royalty invoices for payPeriod (all franchise branches) |
| GET | `/api/v1/coaching/royalties/[id]` | Get royalty |
| POST | `/api/v1/coaching/royalties/[id]/pay` | Pay royalty (creates UniversalInvoice) |
| POST | `/api/v1/coaching/fees/[id]/refund` | Refund fee (creates CoachFeeRefund + UniversalInvoice credit note) |
| POST | `/api/v1/coaching/fees/online-payment-link` | Generate Razorpay payment link for fee |

**Phase 3 — AI Edge (~20 routes):**

| Method | Path | Description |
|---|---|---|
| GET | `/api/v1/coaching/ai-papers` | List AI-generated papers |
| POST | `/api/v1/coaching/ai-papers/generate` | Generate AI paper (input: syllabus, difficulty, topicWeight) |
| GET | `/api/v1/coaching/ai-papers/[id]` | Get AI paper with questions + answer key |
| POST | `/api/v1/coaching/ai-papers/[id]/approve` | Approve AI paper (faculty review) |
| POST | `/api/v1/coaching/ai-papers/[id]/publish` | Publish AI paper → creates CoachExam |
| GET | `/api/v1/coaching/ai-analysis` | List AI analyses (filter: studentId, analysisType) |
| POST | `/api/v1/coaching/ai-analysis/generate` | Generate AI analysis for student (per_exam or weekly) |
| GET | `/api/v1/coaching/ai-analysis/[id]` | Get AI analysis with parent narrative |
| POST | `/api/v1/coaching/ai-analysis/[id]/send-to-parent` | Send parent narrative via WhatsApp |
| GET | `/api/v1/coaching/doubts` | List doubts (filter: studentId, facultyId, status, channel) |
| POST | `/api/v1/coaching/doubts` | Create doubt (from WhatsApp / portal / in-class) |
| GET | `/api/v1/coaching/doubts/[id]` | Get doubt with conversation |
| POST | `/api/v1/coaching/doubts/[id]/ai-answer` | Trigger AI doubt-solver (RAG over KnowledgeDocument) |
| POST | `/api/v1/coaching/doubts/[id]/faculty-reply` | Faculty reply to doubt |
| POST | `/api/v1/coaching/doubts/[id]/escalate` | Escalate to owner (R3 Customer Service) |
| GET | `/api/v1/coaching/parent-otp/send` | Send OTP to parent phone (WhatsApp template) |
| POST | `/api/v1/coaching/parent-otp/verify` | Verify OTP → issue parent JWT |
| GET | `/api/v1/coaching/parent-portal/me` | Parent portal — get own child's records (with JWT) |
| GET | `/api/v1/coaching/parent-portal/attendance` | Parent portal — child's attendance |
| GET | `/api/v1/coaching/parent-portal/fees` | Parent portal — child's fees + Razorpay pay link |
| GET | `/api/v1/coaching/parent-portal/results` | Parent portal — child's report cards |
| POST | `/api/v1/coaching/parent-portal/doubt` | Parent portal — raise doubt |

**Phase 4 — Moat + Scale (~15 routes):**

| Method | Path | Description |
|---|---|---|
| GET | `/api/v1/coaching/videos` | List videos (filter: batchIds, subject, chapter, status) |
| POST | `/api/v1/coaching/videos` | Upload video (multipart → VideoStorage) |
| GET | `/api/v1/coaching/videos/[id]` | Get video with chapters + view count |
| PATCH | `/api/v1/coaching/videos/[id]` | Update video metadata |
| DELETE | `/api/v1/coaching/videos/[id]` | Delete video |
| GET | `/api/v1/coaching/videos/[id]/stream` | Stream video (signed S3 URL or HLS playlist) |
| POST | `/api/v1/coaching/videos/[id]/view` | Track view (start/update-position/complete) |
| GET | `/api/v1/coaching/live-classes` | List live classes (filter: batchId, status, dateRange) |
| POST | `/api/v1/coaching/live-classes` | Schedule live class (creates Jitsi room) |
| GET | `/api/v1/coaching/live-classes/[id]` | Get live class with join link (moderator/audience JWT) |
| POST | `/api/v1/coaching/live-classes/[id]/start` | Start live class (status: scheduled → live) |
| POST | `/api/v1/coaching/live-classes/[id]/end` | End live class (status: live → completed; saves recording + attendance) |
| POST | `/api/v1/coaching/live-classes/[id]/jitsi-webhook` | Jitsi webhook (participant join/leave, recording ready) |
| GET | `/api/v1/coaching/white-label` | Get white-label settings for tenant |
| PATCH | `/api/v1/coaching/white-label` | Update white-label settings (logo, colors, custom domain) |
| POST | `/api/v1/coaching/white-label/verify-domain` | Verify custom domain DNS (CNAME check) |
| POST | `/api/v1/coaching/ai-timetable-substitution/propose` | R7 PA proposes substitute for leave request |
| GET | `/api/v1/coaching/ai-timetable-substitution` | List pending AI substitution proposals |
| POST | `/api/v1/coaching/ai-timetable-substitution/[id]/approve` | Approve AI substitution → auto-update timetable + notify students |
| POST | `/api/v1/coaching/ai-timetable-substitution/[id]/reject` | Reject AI substitution |
| GET | `/api/v1/coaching/roi` | Coaching ROI dashboard (per-role AI savings + cost + multiple) |

**Total new API routes across all 4 phases: ~110**

### 4.5 Lib files under `src/lib/coaching-erp/`

Each lib file is a focused service module with exported functions. Listed by phase:

**Phase 1 — Academic Core (10 lib files):**

| File | Exports | LOC est. |
|---|---|---|
| `src/lib/coaching-erp/attendance-service.ts` | `markAttendance`, `bulkMarkAttendance`, `listAttendance`, `getAttendanceReport`, `notifyAbsentParent`, `check3DayEscalation`, `check5DayEscalation` | ~300 |
| `src/lib/coaching-erp/exam-service.ts` | `createExam`, `listExams`, `getExam`, `updateExam`, `publishExam`, `generateExamRanking`, `getExamStats` | ~350 |
| `src/lib/coaching-erp/test-series-service.ts` | `createTestSeries`, `listTestSeries`, `getTestSeries`, `updateTestSeries`, `enrollStudent` | ~200 |
| `src/lib/coaching-erp/dpp-service.ts` | `createDpp`, `listDpps`, `getDpp`, `updateDpp`, `submitDppAttempt` | ~200 |
| `src/lib/coaching-erp/mock-test-service.ts` | `createMockTest`, `listMockTests`, `getMockTest`, `generateRanks` | ~150 |
| `src/lib/coaching-erp/question-service.ts` | `createQuestion`, `listQuestions`, `getQuestion`, `updateQuestion`, `importQuestions`, `searchByTopic` | ~250 |
| `src/lib/coaching-erp/attempt-service.ts` | `startAttempt`, `submitAttempt`, `autoGradeAttempt`, `manualGradeAttempt`, `publishAttempt`, `getAttemptStats` | ~350 |
| `src/lib/coaching-erp/report-card-service.ts` | `generateReportCard`, `getReportCard`, `publishReportCard`, `generatePdf`, `sendToParent` | ~300 |
| `src/lib/coaching-erp/performance-service.ts` | `getStudentPerformance`, `getSubjectWiseTrends`, `getTopicWiseMastery`, `getClassAverage` | ~250 |
| `src/lib/coaching-erp/leaderboard-service.ts` | `refreshLeaderboard`, `getLeaderboard`, `getTopThree`, `broadcastTopThree` | ~200 |
| `src/lib/coaching-erp/scholarship-service.ts` | `createScholarship`, `listScholarships`, `renewScholarship`, `revokeScholarship`, `checkRenewalEligibility` | ~200 |

**Phase 2 — Operations Core (12 lib files):**

| File | Exports | LOC est. |
|---|---|---|
| `src/lib/coaching-erp/faculty-service.ts` | `createFaculty`, `listFaculties`, `getFaculty`, `updateFaculty`, `deactivateFaculty`, `getFacultyWorkload`, `recordClassLog` | ~300 |
| `src/lib/coaching-erp/payroll-service.ts` | `generatePayroll`, `listPayrolls`, `approvePayroll`, `payViaRazorpayX`, `getPayrollStats` | ~300 |
| `src/lib/coaching-erp/leave-service.ts` | `requestLeave`, `approveLeave`, `rejectLeave`, `listLeaves`, `assignSubstitute` | ~250 |
| `src/lib/coaching-erp/substitution-service.ts` | `createSubstitution`, `listSubstitutions`, `completeSubstitution`, `notifyStudentsOfSubstitute` | ~200 |
| `src/lib/coaching-erp/admission-service.ts` | `createAdmission`, `listAdmissions`, `advanceAdmissionStatus`, `enrollAdmission`, `transferBatch` | ~350 |
| `src/lib/coaching-erp/lead-service.ts` | `createLead`, `listLeads`, `updateLead`, `convertLead`, `logFollowup`, `getFunnel`, `getConversionStats` | ~300 |
| `src/lib/coaching-erp/timetable-service.ts` | `createTimetable`, `addSlot`, `updateSlot`, `deleteSlot`, `detectTimetableClash`, `getTimetableByBatch`, `getTimetableByFaculty` | ~400 |
| `src/lib/coaching-erp/branch-service.ts` | `createBranch`, `listBranches`, `updateBranch`, `suspendBranch`, `getBranchPnL`, `addBranchUser` | ~300 |
| `src/lib/coaching-erp/royalty-service.ts` | `generateRoyalty`, `listRoyalties`, `payRoyalty`, `getRoyaltyStats` | ~200 |
| `src/lib/coaching-erp/fee-extension-service.ts` | `applyScholarship`, `calculateLateFee`, `refundFee`, `generateGstInvoice`, `createRazorpayLink`, `processPaymentWebhook` | ~400 |
| `src/lib/coaching-erp/whatsapp-flows.ts` | `sendFeeReminder`, `sendAttendanceAlert`, `send3DayEscalation`, `send5DayEscalation`, `sendResultPublished`, `sendOtp`, `sendSubstituteNotification` | ~350 |
| `src/lib/coaching-erp/branch-pnl-service.ts` | `getBranchRevenue`, `getBranchExpenses`, `getBranchFacultyPayout`, `getBranchNetProfit`, `getConsolidatedPnL` | ~250 |

**Phase 3 — AI Edge (8 lib files):**

| File | Exports | LOC est. |
|---|---|---|
| `src/lib/coaching-erp/ai-paper-service.ts` | `generateExamPaper`, `getAiPaper`, `approveAiPaper`, `publishAiPaper`, `computeLlmCost`, `checkBudget` | ~400 |
| `src/lib/coaching-erp/ai-analysis-service.ts` | `generatePerExamAnalysis`, `generateWeeklyAnalysis`, `generateParentNarrative`, `recommendDpps`, `sendToParent` | ~350 |
| `src/lib/coaching-erp/ai-doubt-service.ts` | `createDoubt`, `classifyDoubt`, `ragRetrieve`, `generateAiAnswer`, `computeConfidence`, `escalateToFaculty`, `getDoubtStats` | ~400 |
| `src/lib/coaching-erp/parent-otp-service.ts` | `sendOtp`, `verifyOtp`, `issueParentJwt`, `verifyParentJwt`, `getParentScope` | ~250 |
| `src/lib/coaching-erp/parent-portal-service.ts` | `getChildAttendance`, `getChildFees`, `getChildResults`, `getChildDoubts`, `getChildBroadcasts` | ~300 |
| `src/lib/coaching-erp/copilot-coaching-tools.ts` | `registerCoachingTools` — registers 17 `coaching.*` slugs in `CopilotTool` table + handlers in `tool-handlers.ts` | ~600 |
| `src/lib/coaching-erp/ai-employee-coaching-config.ts` | `extendConfigsWithCoachingTools` — patches R1/R2/R3/R5/R6/R7 `tools` arrays in `configs.ts` to include `coaching.*` slugs | ~200 |
| `src/lib/coaching-erp/rag-retrieval.ts` | `retrieveRelevantChunks` — wraps existing `DocumentChunk` BM25 + embedding similarity for coaching textbook PDFs | ~150 |

**Phase 4 — Moat + Scale (6 lib files):**

| File | Exports | LOC est. |
|---|---|---|
| `src/lib/coaching-erp/video-service.ts` | `uploadVideo`, `transcodeVideo`, `getVideo`, `deleteVideo`, `getSignedStreamUrl`, `trackView` | ~350 |
| `src/lib/coaching-erp/video-storage.ts` | `VideoStorage` abstraction — `upload(localPath, key)`, `getSignedUrl(key, expiry)`, `deleteFile(key)`, `listFiles(prefix)` — swappable backend: Cloudflare R2 / Wasabi / local / S3 | ~250 |
| `src/lib/coaching-erp/live-class-service.ts` | `scheduleLiveClass`, `createJitsiRoom`, `generateJitsiJwt`, `startLiveClass`, `endLiveClass`, `processJitsiWebhook`, `saveRecording`, `captureAttendanceFromJitsi` | ~400 |
| `src/lib/coaching-erp/white-label-service.ts` | `getWhiteLabel`, `updateWhiteLabel`, `verifyDomain`, `applyBrandingToPdf`, `applyBrandingToEmail`, `applyBrandingToWhatsApp` | ~250 |
| `src/lib/coaching-erp/ai-timetable-substitution-service.ts` | `proposeSubstitute`, `listProposals`, `approveProposal`, `rejectProposal`, `applySubstitutionToTimetable` | ~300 |
| `src/lib/coaching-erp/roi-service.ts` | `getCoachingRoiMetrics`, `getFeeCollectedByAi`, `getAttendanceAlertsByAi`, `getExamsGeneratedByAi`, `getDoubtsResolvedByAi`, `getReportCardsByAi`, `getSubstitutionsByAi`, `getTotalAiCost`, `getRoiMultiple` | ~300 |

**Total lib files across all 4 phases: ~36**

### 4.6 AI Employee integrations — `coaching.*` Copilot tools

Register 17 new `coaching.*` tool slugs in the `CopilotTool` Prisma table (via a seed script `prisma/seed-coaching-tools.ts`). Each tool has: `slug`, `name`, `description`, `vertical=Coaching`, `inputSchema`, `outputSchema`, `handlerRef`, `destructive`, `requiresConfirmation`, `rbacRoles`, `examples`.

| Tool slug | Handler ref | Destructive | Confirm | Phase | Used by role(s) |
|---|---|---|---|---|---|
| `coaching.admit_student` | `service:coaching-erp/admission-service.enrollAdmission` | true | true | 2 | R1, R6 |
| `coaching.mark_attendance` | `service:coaching-erp/attendance-service.markAttendance` | false | false | 1 | R3 |
| `coaching.create_exam_paper` | `service:coaching-erp/exam-service.createExam` | false | true | 1 | R6 |
| `coaching.grade_attempt` | `service:coaching-erp/attempt-service.autoGradeAttempt` | false | false | 1 | R6 |
| `coaching.generate_report_card` | `service:coaching-erp/report-card-service.generateReportCard` | false | true | 1 | R6 |
| `coaching.publish_leaderboard` | `service:coaching-erp/leaderboard-service.broadcastTopThree` | true | true | 1 | R5 |
| `coaching.recommend_dpp` | `service:coaching-erp/ai-analysis-service.recommendDpps` | false | false | 3 | R3, R7 |
| `coaching.book_doubt_session` | `service:coaching-erp/ai-doubt-service.escalateToFaculty` | false | false | 3 | R3 |
| `coaching.substitute_faculty` | `service:coaching-erp/ai-timetable-substitution-service.proposeSubstitute` | true | true | 4 | R7 |
| `coaching.create_timetable` | `service:coaching-erp/timetable-service.createTimetable` | false | true | 2 | R6 |
| `coaching.request_substitute` | `service:coaching-erp/substitution-service.createSubstitution` | false | true | 2 | R7 |
| `coaching.run_payroll` | `service:coaching-erp/payroll-service.generatePayroll` | true | true | 2 | R6 |
| `coaching.send_fee_reminder` | `service:coaching-erp/whatsapp-flows.sendFeeReminder` | false | false | 2 | R2 |
| `coaching.ai_generate_paper` | `service:coaching-erp/ai-paper-service.generateExamPaper` | false | true | 3 | R6, R7 |
| `coaching.ai_analyze_performance` | `service:coaching-erp/ai-analysis-service.generateWeeklyAnalysis` | false | false | 3 | R3, R7 |
| `coaching.ai_answer_doubt` | `service:coaching-erp/ai-doubt-service.generateAiAnswer` | false | false | 3 | R7 |
| `coaching.send_otp_whatsapp` | `service:coaching-erp/parent-otp-service.sendOtp` | false | false | 3 | R1 |
| `coaching.verify_otp_whatsapp` | `service:coaching-erp/parent-otp-service.verifyOtp` | false | false | 3 | R1 |

**Per-role `tools` array patches in `src/lib/ai-employee/configs.ts`:**
- R1 (Receptionist) — add: `coaching.admit_student`, `coaching.send_otp_whatsapp`, `coaching.verify_otp_whatsapp`
- R2 (Salesperson) — add: `coaching.send_fee_reminder`
- R3 (Customer Service) — add: `coaching.mark_attendance`, `coaching.recommend_dpp`, `coaching.book_doubt_session`, `coaching.ai_analyze_performance`
- R5 (Marketer) — add: `coaching.publish_leaderboard`
- R6 (Back-Office) — add: `coaching.create_exam_paper`, `coaching.grade_attempt`, `coaching.generate_report_card`, `coaching.create_timetable`, `coaching.run_payroll`, `coaching.ai_generate_paper`, `coaching.admit_student`
- R7 (Personal Assistant) — add: `coaching.substitute_faculty`, `coaching.request_substitute`, `coaching.recommend_dpp`, `coaching.ai_analyze_performance`, `coaching.ai_answer_doubt`, `coaching.ai_generate_paper`

### 4.7 WhatsApp native flows (5 templates to pre-approve)

Pre-approve 5 WhatsApp Business templates via Meta Business Manager before launch (each takes 24-48h approval):

| Template name | Category | Variables | Purpose |
|---|---|---|---|
| `coaching_fee_reminder` | utility | `{parentName}`, `{studentName}`, `{amount}`, `{dueDate}`, `{razorpayLink}` | Fee reminder T-0, T+3, T+7 |
| `coaching_attendance_alert` | utility | `{parentName}`, `{studentName}`, `{batchName}`, `{date}` | Same-day absent notify |
| `coaching_attendance_alert_3day` | utility | `{parentName}`, `{studentName}`, `{batchName}` | 3-day absence escalation |
| `coaching_result_published` | utility | `{parentName}`, `{studentName}`, `{term}`, `{classRank}`, `{batchSize}`, `{pdfUrl}` | Report card publish |
| `coaching_otp_login` | authentication | `{otpCode}` | Parent OTP login |

All templates dispatched via `src/lib/whatsapp-service.ts.sendTemplate()` (existing). Audit trail to `Broadcast` + `BroadcastRecipient` (existing models).

### 4.8 Razorpay integration for fee collection (use existing `razorpay-service.ts` + `UniversalPayment`)

- **Payment link generation**: `razorpay-service.ts.createPaymentLink({amount, description, customer})` — returns short link sent via WhatsApp template.
- **Payment webhook**: `/api/v1/coaching/fees/razorpay-webhook` (new) — on `payment.captured` event, find `CoachingFeeRecord` by `razorpayPaymentId`, update `status = paid`, stamp `paymentDate`, create `UniversalPayment` (method=razorpay, status=captured, gatewayPaymentId=razorpay_payment_id).
- **Razorpay X for payroll** (Phase 2): `razorpay-service.ts.createPayout({accountNumber, ifsc, amount, purpose})` → creates `UniversalPayment` (method=razorpay, status=captured) → links to `CoachPayroll.universalPaymentId`.
- **GST invoice on payment**: when fee has GST-applicable component, on `CoachingFeeRecord.status = paid`, auto-generate `UniversalInvoice` (kind=invoice) with HSN 998314 / 9983 for taxable + HSN 999293 (exempt) for tuition, auto-stamp IRN + QR (e-invoice) if B2B.

### 4.9 Video streaming (S3-compatible object storage abstraction)

- `src/lib/coaching-erp/video-storage.ts` — `VideoStorage` interface with methods: `upload(localPath, key)`, `getSignedUrl(key, expirySeconds)`, `deleteFile(key)`, `listFiles(prefix)`.
- Backend implementations (swappable via env var `VIDEO_STORAGE_BACKEND`):
  - `CloudflareR2Storage` (default for prod — zero egress fees) — uses AWS S3 SDK with R2 endpoint.
  - `WasabiStorage` (alternative — cheap storage) — uses AWS S3 SDK with Wasabi endpoint.
  - `LocalStorage` (default for dev) — writes to `/public/videos/{tenantId}/{key}`.
  - `S3Storage` (Amazon S3 — most expensive) — uses AWS S3 SDK.
- Transcoding: `ffmpeg` (in a Node.js child process or a separate queue worker) → HLS playlist (m3u8) at 240p / 360p / 720p / 1080p.
- Signed URL expiry: 1 hour for streaming; client uses HLS.js for browsers that don't natively support HLS (Chrome/Firefox — Safari does natively).

### 4.10 Live class (Jitsi Meet open-source integration)

- **Jitsi Meet** — open-source WebRTC video conferencing; self-hostable on `live.{customDomain}` via Docker (`jitsi/docker-jitsi-meet` repo).
- **Integration approach**: embed Jitsi iframe via `iframe` HTML element pointing to `https://{jitsiDomain}/{roomName}?jwt={jwt}` — JWT signed with the Jitsi server's shared secret.
- **JWT generation**: per-participant JWT — moderator (faculty) with `cockpit` rights, audience (student/parent) with `isModerator=false` + `livestreaming` rights.
- **Recording**: Jitsi Jibri (recording component) — auto-starts on class start if `recordingEnabled = true` → on class end, recording MP4 saved to `VideoStorage` → auto-creates `CoachVideo` row.
- **Attendance auto-capture**: Jitsi external API (iframe `postMessage`) — participant join/leave events → `attendanceJson`; on class end, auto-create `CoachingAttendance` rows per participant (status = present if duration ≥ 50%).
- **Optional Zoom integration** (Phase 5+ — NOT in Phase 1-4): Zoom OAuth + Zoom Meeting API — documented as future path.

### 4.11 Face recognition attendance (Phase 5+ optional — NOT in Phase 1-4)

- **Approach A**: `face-api.js` (TensorFlow.js) in-browser — client-side face landmark + recognition; faculty takes class photo at start → browser identifies each student face → marks present. Pros: no server infra. Cons: requires student face enrollment (one-time photo); accuracy in low light + mask + glasses is 80-90%.
- **Approach B**: Python microservice with `deepface` library — server-side face recognition via REST API; faculty uploads photo → service returns identified student IDs. Pros: better accuracy (uses SFace + Facenet512 models). Cons: requires Python microservice (Docker container).
- **Document**: `docs/face-recognition-attendance.md` — both approaches documented, recommended for Phase 5+ when institutes request biometric attendance.
- **NOT implemented in Phase 1-4** — manual attendance only.

---

## 5. Phase-wise Breakdown

The heart of the document. Split into 4 phases, each implementable in one focused session.

### Phase 1 — Academic Core (~5,000 LOC, 4-6 weeks)

**Objective:** Close the "this isn't a coaching ERP" gap by adding the academic modules (attendance CRUD, exams, test series, DPP, mock tests, question bank, attempts, report cards, performance analytics, leaderboard, scholarship).

**Prisma models to create (10 new):**
- `CoachExam`, `CoachTestSeries`, `CoachDpp`, `CoachMockTest`, `CoachQuestion`, `CoachAttempt`, `CoachReportCard`, `CoachPerformanceAnalytics`, `CoachLeaderboard`, `CoachScholarship`
- **Extensions**: `CoachingStudent` (add `parentOtpHash`, `parentOtpExpiresAt`, `secondaryParentPhone`, `siblingsJson`, `branchId`); `CoachingBatch` (add `branchId`, `academicYear`, `waitlistCapacity`, `promotionBatchId`); reverse relations on `Tenant`.

**API routes to create (~35 new):**
- Attendance CRUD + bulk + report (7 routes)
- Exams CRUD + publish + generate-ranking (8 routes)
- Test series CRUD (5 routes)
- DPPs CRUD (5 routes)
- Mock tests CRUD (2 routes)
- Questions CRUD + import (5 routes)
- Attempts CRUD + submit + auto-grade + manual-grade + publish (6 routes)
- Report cards CRUD + publish (4 routes)
- Performance analytics (2 routes)
- Leaderboard + refresh (2 routes)
- Scholarships CRUD (5 routes)

**Lib files to create (10 new):**
- `attendance-service.ts`, `exam-service.ts`, `test-series-service.ts`, `dpp-service.ts`, `mock-test-service.ts`, `question-service.ts`, `attempt-service.ts`, `report-card-service.ts`, `performance-service.ts`, `leaderboard-service.ts`, `scholarship-service.ts`

**UI tab files to create or modify:**
- Modify existing `coaching-tab.tsx` (1,549 LOC) — add new top-level tab "Academics" alongside existing "Students" / "Batches" / "Fees"
- Create new `coach-academic-tab.tsx` (~600 LOC) — sub-tabs: Exams / Test Series / DPPs / Mock Tests / Questions
- Create new `coach-attendance-tab.tsx` (~500 LOC) — bulk mark + report
- Create new `coach-performance-tab.tsx` (~600 LOC) — report cards + analytics + leaderboard + scholarship
- (Total new UI LOC: ~1,700)

**AI Employee configs / Copilot tools to register:**
- Add 4 Copilot tools to `CopilotTool` table: `coaching.create_exam_paper`, `coaching.grade_attempt`, `coaching.generate_report_card`, `coaching.publish_leaderboard`
- Patch R3 (Customer Service) `tools` array → add `coaching.mark_attendance`
- Patch R5 (Marketer) `tools` array → add `coaching.publish_leaderboard`
- Patch R6 (Back-Office) `tools` array → add `coaching.create_exam_paper`, `coaching.grade_attempt`, `coaching.generate_report_card`
- Extend `COACHING_CONFIG` in `src/lib/industry-proactive.ts` — add daily action `coaching.publish_attempt_results` (cron `0 19 * * *` — auto-publish attempts at 7 PM after exams)

**Acceptance criteria (Phase 1):**
- [ ] 10 new Prisma models + 3 extended models + reverse relations on Tenant
- [ ] 11 new lib files under `src/lib/coaching-erp/`
- [ ] ~35 new API routes under `/api/v1/coaching/`
- [ ] 3 new dashboard sub-tab files + extension to `coaching-tab.tsx`
- [ ] 4 new `coaching.*` Copilot tools registered
- [ ] R3, R5, R6 `tools` arrays extended
- [ ] `COACHING_CONFIG` extended with publish-attempt-results action
- [ ] `bun run db:push` succeeds
- [ ] Dev server compiles with 0 errors
- [ ] Lint clean
- [ ] Agent Browser can mark attendance + create exam + attempt exam + see report card + see leaderboard

**Test requirements (Phase 1):**
- `tests/coaching-academic.test.ts` (~500 LOC, ~50 assertions) — attendance CRUD + bulk + report
- `tests/coaching-exams.test.ts` (~600 LOC, ~50 assertions) — exam + test series + DPP + mock test CRUD + attempt + auto-grade + rank
- `tests/coaching-questions.test.ts` (~300 LOC, ~30 assertions) — question CRUD + import
- `tests/coaching-performance.test.ts` (~500 LOC, ~20 assertions) — report card + analytics + leaderboard + scholarship
- **Total: 4 test files, ~150 assertions**

### Phase 2 — Operations Core (~5,500 LOC, 4-6 weeks)

**Objective:** Close the "this isn't an ERP" gap by adding operations (faculty + payroll + leave + substitution + admission CRM + leads + timetable + multi-branch + royalty + fee GST + refund + Razorpay + WhatsApp fee reminders).

**Prisma models to create (11 new):**
- `CoachFaculty`, `CoachFacultyClassLog`, `CoachPayroll`, `CoachLeaveRequest`, `CoachSubstitution`, `CoachAdmission`, `CoachLead`, `CoachTimetable`, `CoachTimetableSlot`, `CoachBranch`, `CoachBranchUser`, `CoachRoyalty`
- **Extensions**: `CoachingFeeRecord` (add `invoiceId`, `scholarshipId`, `refundOf`, `lateFeeAmount`, `gstRate`, `gstAmount`, `scholarshipAmount`, `razorpayPaymentId`, `paymentInitiatedBy`); `CoachingStudent` (add `branchId` — already added in Phase 1 schema stub); `CoachingBatch` (add `branchId` — already added in Phase 1); reverse relations on `Tenant`.

**API routes to create (~40 new):**
- Faculty CRUD + classes + workload (8 routes)
- Payroll CRUD + generate + approve + pay (6 routes)
- Leaves CRUD + approve + reject (5 routes)
- Substitutions CRUD (3 routes)
- Admissions CRUD + enroll (5 routes)
- Leads CRUD + convert + funnel + conversion-stats (8 routes)
- Timetables CRUD + slots + clash-check (8 routes)
- Branches CRUD + pnl + users (8 routes)
- Royalties CRUD + generate + pay (4 routes)
- Fee extension: refund + online-payment-link (2 routes)
- (Phase 2 cumulative total: ~57 routes including extension)

**Lib files to create (12 new):**
- `faculty-service.ts`, `payroll-service.ts`, `leave-service.ts`, `substitution-service.ts`, `admission-service.ts`, `lead-service.ts`, `timetable-service.ts`, `branch-service.ts`, `royalty-service.ts`, `fee-extension-service.ts`, `whatsapp-flows.ts`, `branch-pnl-service.ts`

**UI tab files to create or modify:**
- Create new `coach-faculty-tab.tsx` (~600 LOC) — faculty list + payroll + leave + substitution
- Create new `coach-admission-tab.tsx` (~500 LOC) — leads funnel + admission flow
- Create new `coach-timetable-tab.tsx` (~500 LOC) — weekly + daily + agenda views + clash detection UI
- Create new `coach-branch-tab.tsx` (~500 LOC) — multi-branch + per-branch P&L + royalty
- Modify existing `coaching-tab.tsx` — add new top-level tabs "Faculty", "Admissions", "Timetable", "Branches"
- (Total new UI LOC: ~2,100)

**AI Employee configs / Copilot tools to register:**
- Add 5 Copilot tools: `coaching.admit_student`, `coaching.create_timetable`, `coaching.request_substitute`, `coaching.run_payroll`, `coaching.send_fee_reminder`
- Patch R1 (Receptionist) → add `coaching.admit_student`
- Patch R2 (Salesperson) → add `coaching.send_fee_reminder`
- Patch R6 (Back-Office) → add `coaching.create_timetable`, `coaching.run_payroll`, `coaching.admit_student`
- Patch R7 (Personal Assistant) → add `coaching.request_substitute`
- Extend `COACHING_CONFIG` — replace existing `coaching.fee_reminder` trigger with actual WhatsApp dispatch (not just AiActionProposal) via `whatsapp-flows.sendFeeReminder`
- Pre-approve 2 WhatsApp templates: `coaching_fee_reminder`, `coaching_attendance_alert`

**Acceptance criteria (Phase 2):**
- [ ] 11 new Prisma models + 1 extended model (`CoachingFeeRecord`) + reverse relations on Tenant
- [ ] 12 new lib files under `src/lib/coaching-erp/`
- [ ] ~40 new API routes under `/api/v1/coaching/`
- [ ] 4 new dashboard sub-tab files + extension to `coaching-tab.tsx`
- [ ] 5 new `coaching.*` Copilot tools registered
- [ ] R1, R2, R6, R7 `tools` arrays extended
- [ ] Fee reminders actually dispatched via WhatsApp (not just AiActionProposal)
- [ ] 2 WhatsApp templates pre-approved + registered
- [ ] Razorpay payment link generation works (test mode)
- [ ] Razorpay webhook updates fee status (test mode)
- [ ] Razorpay X payroll payout (test mode)
- [ ] GST invoice auto-generated for taxable fee components
- [ ] Refund auto-creates credit note + reverses scholarship + reverses GST
- [ ] Timetable clash detection returns all 4 clash types
- [ ] Per-branch P&L dashboard refreshes daily
- [ ] Royalty invoice auto-generated for franchise branches
- [ ] `bun run db:push` succeeds
- [ ] Dev server compiles with 0 errors
- [ ] Lint clean
- [ ] Agent Browser can create faculty + run payroll + create timetable with clash detection + manage leads + create branch + view per-branch P&L

**Test requirements (Phase 2):**
- `tests/coaching-faculty.test.ts` (~500 LOC, ~30 assertions) — faculty CRUD + payroll + leave + substitution
- `tests/coaching-admission.test.ts` (~500 LOC, ~30 assertions) — lead → admission → enrollment flow
- `tests/coaching-timetable.test.ts` (~400 LOC, ~40 assertions) — timetable CRUD + clash detection (4 clash types)
- `tests/coaching-branch.test.ts` (~400 LOC, ~30 assertions) — branch CRUD + per-branch P&L + royalty
- `tests/coaching-fee-extensions.test.ts` (~500 LOC, ~50 assertions) — GST invoice + refund + Razorpay + WhatsApp reminder
- **Total: 5 test files, ~180 assertions**

### Phase 3 — AI Edge (~5,500 LOC, 5-7 weeks)

**Objective:** Build the AI differentiators (AI exam paper generation, AI doubt-solving chat, AI performance insights, parent OTP login via WhatsApp, 4 AI Employee tool registrations for coaching).

**Prisma models to create (4 new):**
- `CoachAiPaper`, `CoachAiAnalysis`, `CoachDoubt`, `CoachParentOtp`
- **Extensions**: `CoachExam` (add `aiPaperId` — already added in Phase 1 schema stub); `CoachingStudent` (add relations: `doubts`, `aiAnalysis`); `CoachReportCard` (add `aiGeneratedNarrative` — already in Phase 1 schema); reverse relations on `Tenant`.

**API routes to create (~20 new):**
- AI papers: list + generate + get + approve + publish (5 routes)
- AI analysis: list + generate + get + send-to-parent (4 routes)
- Doubts: list + create + get + ai-answer + faculty-reply + escalate (6 routes)
- Parent OTP: send + verify (2 routes)
- Parent portal: me + attendance + fees + results + doubt (5 routes)
- (Phase 3 cumulative: ~22 routes)

**Lib files to create (8 new):**
- `ai-paper-service.ts`, `ai-analysis-service.ts`, `ai-doubt-service.ts`, `parent-otp-service.ts`, `parent-portal-service.ts`, `copilot-coaching-tools.ts`, `ai-employee-coaching-config.ts`, `rag-retrieval.ts`

**UI tab files to create or modify:**
- Create new `coach-ai-tab.tsx` (~600 LOC) — AI paper generation + AI analysis + AI doubt chat
- Create new `coach-parent-portal-tab.tsx` (~500 LOC) — parent OTP login + portal view (read-only)
- Modify existing `coaching-tab.tsx` — add new top-level tabs "AI Tools", "Parent Portal"
- (Total new UI LOC: ~1,100)

**AI Employee configs / Copilot tools to register:**
- Add 6 Copilot tools: `coaching.ai_generate_paper`, `coaching.ai_analyze_performance`, `coaching.ai_answer_doubt`, `coaching.send_otp_whatsapp`, `coaching.verify_otp_whatsapp`, `coaching.recommend_dpp`
- Patch R1 (Receptionist) → add `coaching.send_otp_whatsapp`, `coaching.verify_otp_whatsapp`
- Patch R3 (Customer Service) → add `coaching.recommend_dpp`, `coaching.ai_analyze_performance`, `coaching.book_doubt_session`
- Patch R6 (Back-Office) → add `coaching.ai_generate_paper`
- Patch R7 (Personal Assistant) → add `coaching.recommend_dpp`, `coaching.ai_analyze_performance`, `coaching.ai_answer_doubt`, `coaching.ai_generate_paper`
- Extend `COACHING_CONFIG` — add weekly action `coaching.weekly_parent_narrative` (cron `0 9 * * 1` — Monday 9 AM) — auto-generates parent narrative for all active students + WhatsApp's to parent
- Pre-approve 2 WhatsApp templates: `coaching_result_published`, `coaching_otp_login`
- Add RAG pipeline — upload textbook PDFs (NCERT + RD Sharma) to `KnowledgeDocument` via existing `/api/v1/documents/route.ts` (Phase 3 — uploaded by institute admin via dashboard)

**Acceptance criteria (Phase 3):**
- [ ] 4 new Prisma models + reverse relations on Tenant
- [ ] 8 new lib files under `src/lib/coaching-erp/`
- [ ] ~20 new API routes under `/api/v1/coaching/`
- [ ] 2 new dashboard sub-tab files + extension to `coaching-tab.tsx`
- [ ] 6 new `coaching.*` Copilot tools registered
- [ ] R1, R3, R6, R7 `tools` arrays extended
- [ ] AI exam paper generation pipeline works end-to-end (syllabus → LLM → questions + answer key) within 30 seconds for 100 questions
- [ ] AI performance insights generated weekly (Monday 9 AM) + WhatsApp'd to parents
- [ ] AI doubt-solving chat works via WhatsApp + portal with RAG over uploaded textbook PDFs
- [ ] Parent OTP login works via WhatsApp template
- [ ] LLM cost metered per AI paper + per AI analysis + per AI doubt answer via `trackAiUsage` + `CopilotTenantBudget`
- [ ] Per-tenant budget enforcement (over-budget blocks AI generation)
- [ ] 2 WhatsApp templates pre-approved + registered
- [ ] RAG retrieval uses existing `DocumentChunk` infrastructure
- [ ] `bun run db:push` succeeds
- [ ] Dev server compiles with 0 errors
- [ ] Lint clean
- [ ] Agent Browser can: generate AI exam paper + view AI performance insights + raise doubt via portal + parent OTP login

**Test requirements (Phase 3):**
- `tests/coaching-ai-paper.test.ts` (~500 LOC, ~40 assertions) — AI paper generation pipeline + budget enforcement
- `tests/coaching-ai-analysis.test.ts` (~400 LOC, ~40 assertions) — per-exam + weekly analysis + parent narrative generation
- `tests/coaching-ai-doubt.test.ts` (~500 LOC, ~40 assertions) — doubt CRUD + RAG retrieval + AI answer + confidence + faculty escalation
- `tests/coaching-parent-otp.test.ts` (~400 LOC, ~40 assertions) — OTP send + verify + JWT issue + parent portal scope
- `tests/coaching-parent-portal.test.ts` (~400 LOC, ~40 assertions) — parent portal read-only access to child's records
- **Total: 5 test files, ~200 assertions**

### Phase 4 — Moat + Scale (~2,000 LOC, 3-4 weeks)

**Objective:** Build the moat (white-label branding + AI timetable substitution + video library + live class + per-action ROI tracking for coaching AI Employees).

**Prisma models to create (5 new):**
- `CoachVideo`, `CoachVideoView`, `CoachLiveClass`, `CoachWhiteLabelSetting`, `CoachAiTimetableSubstitution`
- **Extensions**: `CoachFaculty` (add `liveClasses` relation); `CoachingBatch` (add `liveClasses` relation); reverse relations on `Tenant`.

**API routes to create (~15 new):**
- Videos: list + upload + get + update + delete + stream + view (7 routes)
- Live classes: list + create + get + start + end + jitsi-webhook (6 routes)
- White-label: get + update + verify-domain (3 routes)
- AI timetable substitution: propose + list + approve + reject (4 routes)
- ROI: get coaching ROI dashboard (1 route)
- (Phase 4 cumulative: ~21 routes)

**Lib files to create (6 new):**
- `video-service.ts`, `video-storage.ts`, `live-class-service.ts`, `white-label-service.ts`, `ai-timetable-substitution-service.ts`, `roi-service.ts`

**UI tab files to create or modify:**
- Create new `coach-video-tab.tsx` (~400 LOC) — video library + live class schedule
- Create new `coach-white-label-tab.tsx` (~300 LOC) — branding settings
- Create new `coach-roi-tab.tsx` (~400 LOC) — per-action ROI dashboard widget
- Modify existing `coaching-tab.tsx` — add new top-level tabs "Videos", "White Label", "ROI"
- (Total new UI LOC: ~1,100)

**AI Employee configs / Copilot tools to register:**
- Add 2 Copilot tools: `coaching.substitute_faculty`, `coaching.book_doubt_session` (book_doubt_session registered in Phase 3 lib but slug only registered in Phase 4 for use by R3)
- Patch R7 (Personal Assistant) → add `coaching.substitute_faculty`
- Add `next.config.ts` rewrite rule for custom domain support — `live.{customDomain}` → Jitsi server (configurable); `app.{customDomain}` → coaching dashboard; `parents.{customDomain}` → parent portal

**Acceptance criteria (Phase 4):**
- [ ] 5 new Prisma models + reverse relations on Tenant
- [ ] 6 new lib files under `src/lib/coaching-erp/`
- [ ] ~15 new API routes under `/api/v1/coaching/`
- [ ] 3 new dashboard sub-tab files + extension to `coaching-tab.tsx`
- [ ] 2 new `coaching.*` Copilot tools registered
- [ ] R7 `tools` array extended with `coaching.substitute_faculty`
- [ ] Video upload + transcode + stream works end-to-end (S3-compatible storage)
- [ ] Live class scheduling + Jitsi iframe + recording auto-stored + attendance auto-captured
- [ ] White-label branding applied to dashboard + portal + PDFs
- [ ] Custom domain DNS verification works (CNAME check)
- [ ] AI timetable substitution auto-fires on leave approval
- [ ] Per-action ROI dashboard widget shows 6 coaching-specific metrics
- [ ] `next.config.ts` rewrite rules work in production
- [ ] `bun run db:push` succeeds
- [ ] Dev server compiles with 0 errors
- [ ] Lint clean
- [ ] Agent Browser can: upload video + schedule live class + edit white-label + view ROI dashboard + view AI substitution proposals

**Test requirements (Phase 4):**
- `tests/coaching-video.test.ts` (~400 LOC, ~40 assertions) — video upload + transcode + stream + view-tracking
- `tests/coaching-live-class.test.ts` (~400 LOC, ~40 assertions) — schedule + start + end + recording + attendance
- `tests/coaching-white-label.test.ts` (~300 LOC, ~40 assertions) — white-label CRUD + domain verification + branding applied to PDF/email
- **Total: 3 test files, ~120 assertions**

### Phase 5+ — Future (NOT in scope for v1)

- Face recognition attendance (face-api.js / deepface Python microservice) — documented in `docs/face-recognition-attendance.md`
- Faculty full salary + PF/ESI/TDS payroll (Phase 2 keeps per-class payout; full salary + tax in Phase 5+)
- Zoom integration (alternative to Jitsi — for institutes that prefer Zoom)
- Homework/assignment/digital notebook (Classplus pattern)
- Online exam proctoring (proctored mock tests)
- Multi-language DPP/test-series content (Hindi + English + regional)
- AI homework checking (OCR + LLM-grade subjective)
- AI CRM auto-reply on WhatsApp for admission enquiries (24x7 — R1 Receptionist with RAG over admission FAQ PDF)
- DPP timers + digital notebook
- ASSET catalog listing for coaching (consumer-facing marketplace — visible to parents browsing for coaching institutes)

---

## 6. Non-Goals (explicitly out of scope)

- **Not building a separate mobile app** — we use the existing Next.js PWA (already installable on Android/iOS home screen). Mobile app parity is achieved via PWA + WhatsApp + parent portal.
- **Not building a separate parent app** — parent uses the WhatsApp channel (auto-fire templates for fee reminders, attendance alerts, result publications, doubt replies, OTP login) + PWA parent portal (read-only view of child's records via OTP JWT). This is the same approach Classplus takes — they don't ship a separate "parent app"; they bundle parent features into their main app + WhatsApp.
- **Not building our own video CDN** — use S3-compatible object storage (Cloudflare R2 default for prod / Wasabi / local / S3 — swappable via `VideoStorage` lib). Cloudflare R2 has zero egress fees — best for video streaming.
- **Not building our own live-class infrastructure** — use Jitsi Meet open-source (self-hostable on `live.{customDomain}` via Docker). Zoom/Google Meet integration deferred to Phase 5+ if institutes request.
- **Not building biometric face-recognition in Phase 1-4** — document the approach with `face-api.js` (in-browser) or `deepface` (Python microservice) in `docs/face-recognition-attendance.md`; implement in Phase 5+ only when institutes request biometric attendance. Manual attendance only in v1.
- **Not building a separate payment gateway** — use existing Razorpay (`razorpay-service.ts`) + `UniversalPayment`. No PayU/Cashfree integration in v1.
- **Not building a separate WhatsApp Business account per institute** — use the existing tenant's WhatsApp Business account (one per tenant, configured via WhatsApp Business API). White-label display name (`whatsappBusinessDisplayName`) is configurable per tenant but the underlying WABA account is shared per tenant.
- **Not building our own LLM** — use Z.AI LLM (existing integration in `src/lib/ai.ts`). No OpenAI / Anthropic / Gemini integration in v1.
- **Not building our own RAG infrastructure** — reuse existing `KnowledgeDocument` / `DocumentChunk` / `DocumentChunkEmbedding` (BM25 + 384-dim embedding from `Xenova/all-MiniLM-L6-v2`).
- **Not building our own GST/e-invoice/e-way bill infrastructure** — reuse existing `kirana-gst.ts` + `UniversalInvoice` + e-invoice IRN/QR.
- **Not building our own broadcast/email infrastructure** — reuse existing `AssetPromotion` + `Broadcast` + `BroadcastRecipient` + `ReminderDispatch` + `InsightReport`.
- **Not building AI homework checking** — out of scope for v1 (Phase 5+).
- **Not building online exam proctoring** — out of scope for v1 (Phase 5+).
- **Not building multi-language content** — Phase 5+ (English only in v1; Hindi + regional in Phase 5+).

---

## 7. Risks + Mitigations

| Risk | Probability | Impact | Mitigation |
|---|---|---|---|
| **LLM cost for AI exam paper generation** — 100-question paper generation = ~10K tokens × ₹0.10/1K tokens = ₹1/paper × 30 papers/week × 50 weeks = ₹1,500/year/institute. At scale (10,000 institutes) = ₹1.5 crore/year. | Medium | High | Meter via `trackAiUsage` + budget caps via `CopilotTenantBudget` (existing). Default per-tenant monthly AI budget: ₹500 (Starter), ₹2,000 (Growth), ₹10,000 (Professional). Over-budget blocks AI generation. AI paper generation only triggered when budget remaining > estimated cost. |
| **WhatsApp template approval latency for parent OTP** — Meta Business Manager takes 24-48h to approve authentication templates (OTP). If rejected, parent login breaks. | Medium | High | Pre-approve templates before Phase 3 launch. Start the WhatsApp template approval process at the beginning of Phase 2 (4 weeks before Phase 3 launch). Have a fallback OTP-via-SMS path using existing SMS gateway (lower priority but functional). |
| **Video storage cost** — 100 institutes × 50 videos × 100 MB = 500 GB storage. At Cloudflare R2 $0.015/GB/month = $7.50/month/institute for storage + zero egress (R2 free egress). At Wasabi $0.0069/GB/month = $3.45/month/institute. | Low | Medium | Use Cloudflare R2 (zero egress) for prod. Allow `LocalStorage` backend for dev (writes to `/public/videos/{tenantId}/`). Document storage cost in pricing tiers — pass through to customer (Starter ₹100/mo for 5 GB; Growth ₹500/mo for 50 GB; Professional ₹2,000/mo for 500 GB). |
| **Live class recording size** — 90-min 1080p recording = ~1.5 GB. 100 institutes × 10 live classes/week × 1.5 GB = 1.5 TB/week = 6 TB/month. | Medium | Medium | Set max duration 90 min (configurable per tenant) + auto-trim silence at start/end (via ffmpeg) → reduces size ~20%. Use Cloudflare R2 for storage + HLS streaming (transcoded to 240p/360p/720p for adaptive bitrate). Document recording auto-delete policy (default: 90 days; configurable). |
| **Faculty payroll complexity** — PF/ESI/TDS/PT varies by state + employee count + salary level. | High | Medium | Keep simple per-class payout in Phase 2 (payoutAmount × classesCount = totalPayout; no deductions). Full salary + PF/ESI/TDS in Phase 5+ (or integrate with Razorpay X Payroll which handles PF/ESI/TDS as a service). Document "payroll complexity — Phase 5+" in `coach-faculty-tab.tsx` UI. |
| **Jitsi self-hosting complexity** — Jitsi requires Docker setup + TURN server + Jibri recording component. | Medium | Medium | Document Jitsi setup in `docs/jitsi-setup.md`. Provide a setup script `scripts/setup-jitsi.sh`. For dev, use `meet.jit.si` (public Jitsi instance — rate-limited). For prod, self-host on `live.{customDomain}` via Docker. Phase 5+ option: switch to Zoom OAuth + Zoom Meeting API (paid but simpler). |
| **Parent OTP delivery failure** — WhatsApp template delivery can fail (network, blocked by Meta, invalid phone). | Medium | Medium | Retry 3 times with 30-second delay. On persistent failure, fallback to SMS OTP via existing SMS gateway. Log delivery status to `CoachParentOtp` row. UI shows "OTP sent via WhatsApp" / "OTP sent via SMS fallback". |
| **AI doubt answer accuracy** — RAG over textbook PDFs may retrieve wrong chunks → LLM hallucinates wrong answer. | High | High | Compute `aiConfidence` (LLM-judge self-assessment or `llm-judge.ts` existing) — if `aiConfidence < 0.7`, escalate to faculty (do not auto-send AI answer to student). Always include `aiCitation` (DocumentChunk IDs cited) so faculty can verify. Track AI answer accuracy via faculty feedback (thumbs up/down → feed into `learning-loop.ts` existing). |
| **Razorpay payment webhook reliability** — Razorpay webhooks can be delayed / duplicated. | Low | Medium | Idempotency check on webhook — if `CoachingFeeRecord.razorpayPaymentId` already exists + `status = paid`, ignore duplicate webhook. Log all webhook events to `AiActionLog` for audit. Retry on Razorpay via `razorpay-service.ts.fetchPayment(paymentId)` if webhook missed (scheduled job every 5 min checks for `CoachingFeeRecord.status = pending` with `razorpayPaymentId` set + not yet webhook'd). |
| **Multi-branch data isolation** — branch admin should not see other branches' data. | Medium | High | `CoachBranchUser.canViewPnL` + `canEditFees` + `canEditAttendance` per-user per-branch. All API routes filter by `branchId` if user is a branch user (not tenant admin). Test `tests/coaching-branch.test.ts` includes branch isolation test (branch admin A cannot see branch B's data). |
| **Timetable clash detection performance** — with 100 batches × 7 days × 5 slots = 3,500 slots, clash detection per slot save must be < 100ms. | Low | Low | Index `CoachTimetableSlot` on `[batchId, dayOfWeek]` + `[facultyId, dayOfWeek]` + `[specificDate]`. Clash detection lib uses Prisma `findMany` with these indexes — should be < 50ms even at 10K slots. Document performance test in `tests/coaching-timetable.test.ts`. |
| **LLM-judge cost** — `llm-judge.ts` calls LLM for confidence assessment → 2x LLM cost per AI action. | Medium | Low | Use `aiConfidence` from LLM response (if LLM supports native confidence) — cheaper. Else use `llm-judge.ts` only for high-stakes actions (AI exam paper generation, AI doubt answer) — not for AI performance insights (low-stakes). |

---

## 8. 4-Phase Plan Summary

| Phase | LOC | New models | New lib files | New API routes | New UI sub-tabs | New Copilot tools | Test files | Assertions | Weeks |
|---|---|---|---|---|---|---|---|---|---|
| **Phase 1 — Academic Core** | ~5,000 | 10 | 11 | ~35 | 3 | 4 | 4 | ~150 | 4-6 |
| **Phase 2 — Operations Core** | ~5,500 | 11 | 12 | ~40 | 4 | 5 | 5 | ~180 | 4-6 |
| **Phase 3 — AI Edge** | ~5,500 | 4 | 8 | ~20 | 2 | 6 | 5 | ~200 | 5-7 |
| **Phase 4 — Moat + Scale** | ~2,000 | 5 | 6 | ~15 | 3 | 2 | 3 | ~120 | 3-4 |
| **Total** | **~18,000** | **30** | **37** | **~110** | **12** | **17** | **17** | **~650** | **16-22** |

**Build order (strictly sequential):**
1. **Phase 1** (Weeks 1-6): Academic Core — `bun run db:push` + 11 lib files + ~35 API routes + 3 UI sub-tabs + 4 Copilot tools + 4 test files + R3/R5/R6 wiring.
2. **Phase 2** (Weeks 7-12): Operations Core — `bun run db:push` + 12 lib files + ~40 API routes + 4 UI sub-tabs + 5 Copilot tools + 5 test files + R1/R2/R6/R7 wiring + Razorpay + WhatsApp templates + multi-branch.
3. **Phase 3** (Weeks 13-19): AI Edge — `bun run db:push` + 8 lib files + ~20 API routes + 2 UI sub-tabs + 6 Copilot tools + 5 test files + R1/R3/R6/R7 wiring + AI paper + AI analysis + AI doubt + parent OTP + RAG.
4. **Phase 4** (Weeks 20-23): Moat + Scale — `bun run db:push` + 6 lib files + ~15 API routes + 3 UI sub-tabs + 2 Copilot tools + 3 test files + R7 wiring + video + live class + white-label + AI substitution + ROI dashboard.

**Each phase is independently shippable but builds on the previous one's models + APIs. If the agent runs out of time, it can commit Phase 1 + restart on Phase 2 without leaving the codebase broken.**

---

## 9. Business model + Pricing (coaching-specific)

| Tier | Price | Features | Target |
|---|---|---|---|
| **Starter** | ₹999/mo (₹10,800/yr) | 1 branch + 100 students + 5 faculty + attendance + exams + DPP + report cards + leaderboard + Razorpay fee collection + WhatsApp fee reminders (100/mo) + 1 AI Employee (R1) | Single-branch K-12 tutoring (Sunita persona) |
| **Growth** | ₹2,499/mo (₹27,000/yr) | 3 branches + 500 students + 20 faculty + everything in Starter + test series + mock tests + scholarship + GST invoice + Razorpay X payroll + 5 AI Employees (R1/R2/R3/R5/R6) + 1,000 WhatsApp/mo + 50 GB video storage | Multi-branch JEE/NEET coaching (Rajesh persona — small) |
| **Professional** | ₹4,999/mo (₹54,000/yr) | 10 branches + 2,000 students + 100 faculty + everything in Growth + video library + live class (Jitsi) + white-label branding + 7 AI Employees (R1-R7) + AI exam paper generation (100/mo) + AI doubt-solving (unlimited) + 500 GB video storage + per-action ROI dashboard | Multi-branch coaching franchise (Rajesh persona — large) |
| **Enterprise** | ₹14,999/mo (₹1.8L/yr) | Unlimited branches + 10,000 students + unlimited faculty + everything in Professional + custom domain + 2 TB video storage + custom AI Employee configs + dedicated support + on-prem option | Allen/Aakash-scale multi-branch coaching chains |

**Revenue streams:**
- SaaS subscription (80% gross margin) — core revenue
- Razorpay payment fee pass-through (2% standard) — pass-through
- WhatsApp Business API pass-through (₹0.85/utility message) — pass-through
- Cloudflare R2 storage pass-through ($0.015/GB/month) — pass-through + 10% markup
- Jitsi self-hosting support (₹10K setup + ₹2K/mo) — optional add-on

**5-year revenue projection (conservative):**
| Year | Paying institutes | Avg revenue/institute/yr | Total revenue |
|---|---|---|---|
| Year 1 (2026-27) | 500 | ₹15,000 (avg of 3 tiers) | ₹75 lakh |
| Year 2 (2027-28) | 2,500 | ₹18,000 | ₹4.5 crore |
| Year 3 (2028-29) | 8,000 | ₹21,000 | ₹16.8 crore |
| Year 4 (2029-30) | 20,000 | ₹24,000 | ₹48 crore |
| Year 5 (2030-31) | 40,000 | ₹27,000 | ₹108 crore |

---

## 10. End of PRD v1.

**Total estimated LOC: ~18,000 across 4 phases. 30 new Prisma models. ~110 new API routes. 37 new lib files. 12 new dashboard sub-tabs. 17 new Copilot tools. 17 test files. ~650 assertions. 16-22 weeks of effort.**

**Next action:** Run the master implementation prompt (`MASTER-PROMPT.md`) — paste each phase into a fresh MindStack AI coding session. Build strictly in order: Phase 1 → Phase 2 → Phase 3 → Phase 4. Each phase is independently shippable but builds on the previous one's models + APIs.

> **END OF COACHING-ERP-PRD-2026 v1.**
