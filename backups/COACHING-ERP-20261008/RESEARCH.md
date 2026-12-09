# Coaching Institute ERP — Industry Research & Scaffolding Inventory

**Task ID:** COACHING-ERP-RESEARCH-20261008
**Agent:** senior-product-researcher
**Date:** 2026-10-08
**Vertical:** Coaching Institute ERP (MindStack AI — Next.js 16 platform)
**India coaching market:** ~$5-7B, growing ~15% YoY (Classplus unicorn, Teachmint well-funded)

---

## 1. Executive Summary

MindStack's current Coaching vertical is a **minimal scaffolding** — 4 Prisma models, 7 API routes (only batches / students / fees / dashboard; **no attendance API despite the model existing**), one proactive AI config with 4 triggers, and a 1,549-line tab UI built around the JEE/NEET/CET use case. It captures the *administrative* spine of a coaching institute (batch + student + fee installment + status) but is missing every **academic** module that defines a coaching ERP: attendance API, exams, DPPs, test series, video lectures, doubt chat, parent app, faculty/payroll, multi-branch, AI paper generation, performance analytics, leaderboards, scholarships, GST invoices, refunds, and WhatsApp-native fee reminders.

The Indian market is dominated by **Classplus** (branded coaching app + commerce + live classes, ₹30-50k/yr flat) and **Teachmint X** (AI interactive flat panel + institute ERP for schools+coaching). International peers (**ClassIn**, **TalentLMS**, **Teachable/Thinkific/Kajabi**) cover the live-classroom and course-creator sides. Open-source (**Fedena**) shows the depth of school-ERP modules (60+).

The differentiator we can claim is the one no Indian coaching ERP has done well: **AI Employees (R1-R7) + WhatsApp-native parent communication + per-action ROI tracking**, on top of a full academic + financial ERP. This research inventories the scaffolding and lists the gaps that must be closed.

---

## 2. Industry Research — Platform-by-Platform

For each platform: **Core modules · Standout modern features · Pricing model · What they DON'T offer (our gap to fill).**

### 2.1 Classplus  (Indian unicorn — coaching center app)
- URL: https://classplusapp.com · App Store: https://apps.apple.com/app/classplus · Pricing analysis: https://allcoaching.in/classplus-pricing
- **Core modules:** Branded coaching app (white-label), live + hybrid batches, course/test-series commerce, fee management with receipts, attendance, enquiry management, parent interaction portal, faculty-side teaching tools, recorded video lectures.
- **Standout modern features:** Own branded app for the institute (not a generic SaaS dashboard), live chat doubt clearing, in-app performance tracking per student, fee receipts sent to parents via app, batch announcements broadcast.
- **Pricing model:** Quote-based — ₹8,000-₹50,000+/year plus commissions (reported by allcoaching.in); published plans ₹29,999 (1 yr) / ₹39,999 (2 yr) for medium/large coaching (classplusapp.com); ~$20/mo entry on Software Advice. Effectively per-institute SaaS subscription, NOT per-student.
- **What they DON'T offer (our gap):** They are app-first and India-only; no AI Employee proactive agents, no per-action ROI tracking, no cross-vertical shared Copilot tool catalogue, no native ERP integrations (GST e-invoice, Tally), no WhatsApp Business API for fee reminders as a first-class channel.

### 2.2 Teachmint (Teachmint X) — Indian, AI-powered hybrid learning
- URL: https://www.teachmint.com · Features: https://www.teachmint.com/features · Fee mgmt: https://www.teachmint.com/fee-management-software
- **Core modules:** AI-powered interactive flat panel (IFP), classroom management, attendance tracking, online admission, fee management, examinations, report cards, automated timetable, transport management, ID card, parent-teacher communication, student management, behavior monitoring, performance analytics.
- **Standout modern features:** AI-native teaching board (Google EDLA-certified device), shared digital workspaces, content libraries, hybrid learning built for IFP hardware, real-time classroom recording + sharing.
- **Pricing model:** Tiered SaaS — basic admission/attendance/fee + advanced report card/automated timetable tiers (per Software Finder Apr 2026); hardware + subscription bundle.
- **What they DON'T offer:** Heavily tied to their own IFP hardware, so institutes without that panel only get a subset; not WhatsApp-native; not built around an AI Employee org chart.

### 2.3 ClassIn — global live classroom + institute management
- URL: https://www.classin.com · Press: https://www.eschoolnews.com, https://www.educationtechnologyinsights.com · Pricing: https://www.getapp.sg
- **Core modules:** Live virtual classroom (interactive whiteboard, breakout rooms, collaborative tools), homework, discussions, assessments, traditional teaching activities, full hybrid learning suite + paired hardware.
- **Standout modern features:** End-to-end pedagogically-based platform (not just video calls), breakout rooms for small-group coaching, full suite of teaching hardware, hybrid-first pedagogy.
- **Pricing model:** Freemium (free trial available); published pricing ~€61/month; contact-based for full plans.
- **What they DON'T offer:** Indian-market specifics (GST, UPI fee collection, WhatsApp parent reminders, regional language DPPs), AI Employee proactive loop, per-action ROI dashboard.

### 2.4 EduBrie / EduBrix / EduBridger / Edubricz (misc ed-tech)
- Note: "EduBirdie" (edubirdie.com) is actually a custom essay writing service — **not a coaching ERP**. The user likely meant **EduBrite** (SaaS LMS for training/certifications — https://elearningindustry.com/elearning-software shows it) and the similarly-named **EduBridger** (https://edubridger.com — "all-in-one platform to manage academy operations, training institutes, online courses, and learners") and **Edubricz** (school activity digital monitoring + resource management on a single platform, https://apps.apple.com/app/edubricz-student-app).
- **EduBrite core modules:** Assessment creation, certification programs, training content delivery, activity tracking, reports. Pricing: SaaS subscription. Gap vs us: corporate-training focused, not India coaching.
- **EduBridger core modules:** Academy operations, training institutes, online courses, learner management. Gap: very generic, no India coaching specialization, no WhatsApp.

### 2.5 BYJU'S / Unacademy — consumer-side feature benchmarks
- URL: https://unacademy.com (Leaderboard + MCQs in Feed — https://unacademy.com) · Compare: https://www.findmyguru.com/compare/unacademy-vs-byjus
- **BYJU'S core modules (consumer):** Live + pre-recorded classes, adaptive practice, mock tests, free mock tests, attendance-style tracking, report cards, classes & scheduling.
- **Unacademy core modules (consumer):** Daily live classes, live polls during class, real-time chat with educators, leaderboard, MCQs in feed, doubts cleared during class.
- **Standout modern features we should benchmark:** Real-time leaderboard during live class, interactive polls, MCQ-in-feed, doubt-clearing inline with class.
- **Note:** BYJU'S insolvency status (per findmyguru, 2026) — read before benchmarking. Unacademy has scaled live infrastructure + continuously added interactive features.
- **What they DON'T offer:** Institute-side ERP (these are consumer apps); not used by coaching center owners to run the institute.

### 2.6 TalentLMS / Teachable / Thinkific / Kajabi — global LMS-style
- TalentLMS: https://www.talentlms.com — cloud LMS, **gamification** (points, badges, leaderboards), course creation, **branching** (independent training sub-portals), certifications. Pricing: Free tier (5 users), Starter $69/mo (40 users), Basic $149/mo (up to 100 users), Plus $229/mo.
- Teachable: https://www.teachable.com — course creator platform, certificates, quizzes, drip schedules. Builder plan $69/mo annual (first tier with zero transaction fees). Solid student experience.
- Thinkific: https://www.thinkific.com — Free tier (1 course, unlimited students, no transaction fees), Basic $40/mo, Start $82/mo, Grow $155/mo, Expand $259/mo.
- Kajabi: https://kajabi.com — All-in-one: courses + memberships + email + landing pages + sales pages + podcast hosting + affiliate management + webinars. Basic $179/mo (5% txn fee), Growth $249/mo (2% txn fee), Pro $499/mo.
- **Standout modern features:** Drip content, affiliate payouts, gamified points/badges, branching for franchises, certifications, paywall + membership tiers.
- **What they DON'T offer (our gap):** India coaching context (GST, UPI, regional languages, parent-app gating, scholarship tracking for entrance exams), WhatsApp-native parent comms, AI Employees.

### 2.7 Fedena / OpenEducat / Gibbon — open-source school/institute mgmt
- Fedena: https://fedena.com · Reviews: https://www.featuredcustomers.com/vendor/fedena · Feature tour: https://fedena.com/feature-tour
- **Core modules:** **60+ smart modules** — admission, attendance, examinations, exam timetables + reports, fee management, HR, transport, gradebook, multi-school management (groups of institutions), report cards, classes & scheduling, communications, student information system, ID cards, mobile app for every user.
- **Standout modern features:** Multi-school management (group of institutions), unlimited students/courses, one secure login, Fedena Connect mobile app (pay fees on mobile, view timetable on the go).
- **Pricing model:** Open-source core (Fedena Community) + paid Pro/Elastic Cloud editions. Unlimited students on all plans.
- **What they DON'T offer:** India coaching-specific academic modules (DPP, test series, JEE/NEET mock tests, parent app with OTP, video lecture streaming), AI Employees, WhatsApp-native.

### 2.8 Toppr / Vidyakul / Teachnook — Indian coaching-focused
- Toppr: https://play.google.com/store/apps/details?id=com.toppr.toppr_ask · https://www.softwaresuggest.com · https://www.bwdisrupt.com
  - **Core modules:** Adaptive practice questions, mock tests, video lessons, live classes, previous year question papers, real-time doubt-clearing (24x7), Edu games.
  - **Standout:** Real-time doubt solving app (Toppr Answr) — instant doubt resolution; adaptive practice that tracks student ability from 5 years of past papers; performance evaluation per attempt.
  - **Pricing:** B2C consumer app (free + paid tiers).
  - **What they DON'T offer:** Institute-side ERP for coaching owners.
- Vidyakul: https://play.google.com/store/apps/details?id=com.vidyakul · https://vidyakul.com
  - **Core modules:** Live classes + recorded lectures, 24x7 doubt solving, free PDF notes + NCERT solutions, exam prep for state boards + CUET + NDA in Hindi + English.
  - **Standout:** State-board + vernacular language content (Hindi/English); focused on Tier 2/3 exam prep.
  - **Pricing:** B2C + educator marketplace model.
- Teachnook: Limited public data — focused on live cohort-based courses; not a coaching ERP.

### 2.9 Vedantu / Whitehat Jr / Cuemath — online-first patterns
- Vedantu: https://www.vedantu.com · SourceForge compare: https://sourceforge.net/software/compare
  - **Core modules:** Live online tutoring, WAVE platform (real-time interactive), early learning program (English phonics, public speaking, coding, math).
  - **Standout:** **Real-Time Leaderboard** + gamified in-class quizzes, interactive two-way online classes.
- WhiteHat Jr: https://www.upeducators.com — Live online 1:1 / 1:4 platform for coding, math, music for kids 6-18.
- Cuemath: https://www.educba.com/cuemath-review · https://www.businesswire.com
  - **Core modules:** Live 1:1 online math tutoring K-12, additional practice + education content, gamified in-class quizzes.
  - **Pricing:** Classes start ~$16; one-on-one or small groups.
  - **Standout:** Google-backed; interactive gamified format + real-time leaderboard.
- **What they DON'T offer (our gap):** These are consumer/online-first tutoring brands; not built for offline/hybrid coaching centers to run their operations. We should adopt their gamification + leaderboard patterns but build for the institute side.

### 2.10 MyKlass / Smartclass / Educaria / iExamination
- **MySmartClass:** https://apps.apple.com — 50+ features, communication, fee management, attendance, performance reports (Russian-language Apple App Store entry — generic coaching management app).
- **Smart Classes (smartclasses.in):** https://smartclasses.in · https://www.capterra.ie — Student inquiry management + followup calling history, attendance, fee collection, **fee reminders**, online exam management, live teaching.
- **Educaria:** No clear coaching-ERP product found in research; appears to be a regional variant.
- **iExamination:** Online examination platform — limited to exam-taking; not a full ERP.

### 2.11 Additional Indian coaching ERP vendors discovered (worth benchmarking)
- **Proctur** (https://proctur.com): India's #1 institute management software, 4000+ schools/colleges/coaching centers. Modules: admissions, fee collection, online classes, live classes with **proctoring**, branded mobile apps, **multi-branch support**, AI-powered analytics.
- **EISdigital** (https://eisdigital.com): Coaching ERP — Inquiry Management, Student Management, Fees Management, Account-Expenditure, Scheduler + Reminder System (Fees Reminder, Task Reminder, Scheduled Reports, Test Schedule, Followup), **LMS Module** with video + live streaming.
- **NextOS** (https://www.nextos.in/coaching-institute-erp-software): AI-Powered Assessments Generator (generate thousands of tests), student mgmt, batch scheduling, fee tracking, attendance, online classes, auto-billing + payment reminders.
- **ClassPro** (https://blog.classpro.in): Cloud platform for coaching center admin — fees, attendance, tests, homework, parent updates, reports.
- **Igniter** (https://www.igniterapp.com): Defines the **9 modules** real coaching ERP must include (batch mgmt, fee collection + GST, etc.).
- **InstiCloud** (https://insti.cloud/features): Admissions, academics, fees, assessments, growth on one platform.
- **Bitotechnologies** (https://bitotechnologies.com): Students, fees, batches, staff + CRM (enquiry & contact), multi-branch management.
- **Vacademy** (https://vacademy.io): AI-Powered LMS + CRM + ERP — Admissions CRM with **WhatsApp**, live classes with auto recordings, test series, online fee payment; flat ₹4,999/month.
- **Classities** (https://classities.com/Solutions): Franchise Education ERP — multi-branch + centralized admissions, fees, staff, analytics.
- **VheTM** (https://vhetm.com/Solutions): Multi-center franchise & skills network — multi-entity CRM, **branch royalty accounting**, regional WhatsApp.
- **Educase** (https://educase.io): Franchise management for schools/preschools — fees, attendance, reports across all centres from one dashboard.
- **ZenoxERP** (https://zenoxerp.com/franchisee-management-software): Franchisee management for institutions.

### 2.12 AI-era features uncovered (directly relevant to MindStack's edge)
- **AI Question Paper Generator** — MyClassboard (https://www.myclassboard.com), PrepAI (https://www.prepai.io), KPOM AI (https://ai.kpomservices.com), Vega (https://www.myvega.ai). All upload syllabus/lecture notes/past papers → exam-ready questions.
- **AI-native school software** — Schoolites (https://schoolites.com): "AI CRM auto-reply on WhatsApp, AI fee reminders, AI timetable substitution, AI exam analysis, AI homework checking" — these map cleanly onto MindStack's R1-R7 AI Employees.
- **WhatsApp automation** — Neera Infotech (https://neerainfotech.com): "Automated WhatsApp updates for attendance, results, and fee reminders. A coaching institute with 8,000 students manages fees, attendance, timetables." This is the pattern MindStack already implements via the channels layer.
- **Performance analytics dashboards** — Result Arena (https://www.resultarena.com/features/performance-analytics), TuitionPlus (https://tuitionplus.co.in/student-performance-tracking), LogicResearchLabs (https://logicresearchlabs.com/student-performance-analytics): subject-wise, batch-wise, class-wise trend tracking + risk indicators.

---

## 3. Industry Standard Features (Table-Stakes)

A complete modern coaching ERP must have at minimum these **18 table-stakes modules** (synthesised from Classplus + Teachmint + Fedena + Proctur + EISdigital + NextOS):

1. Admission & enquiry CRM (lead capture, followup history, source tracking)
2. Student management with parent/guardian info + OTP login
3. Batch / course / section management with capacity + timing + teacher assignment
4. Timetable / class schedule generation (auto-clash-detection)
5. Attendance (daily + per-session, present/absent/late/excused, parent auto-notify)
6. Fee structure setup (per course/batch, installments, scholarships, early-bird)
7. Fee collection (UPI/cash/card/netbanking/cheque, partial payments, refunds)
8. Fee reminders (auto SMS + WhatsApp + email, escalation to parent)
9. Late-fee automation + GST invoices + receipt generation
10. Exams + online test series + mock tests + DPPs (daily practice problems)
11. Report cards + marksheet + subject-wise performance analytics
12. Video lecture streaming + recorded content library (per batch / per course)
13. Live virtual classroom (interactive whiteboard, polls, chat, breakout rooms)
14. Faculty / staff management (profile, subjects, batches, leaves)
15. Payroll + salary + leave management for faculty
16. Parent app / portal (separate OTP-based login, attendance + fee + result view)
17. Multi-branch / center management (consolidated dashboard, per-branch P&L)
18. Mobile app (branded white-label for institute) + basic reports dashboard

---

## 4. Modern / AI-era Differentiators (8-12)

These are the features Classplus/Teachmint are *starting* to add but no Indian coaching ERP has done comprehensively — and MindStack can lead:

1. **AI exam paper generation** (upload syllabus/past papers → question paper in 1 click) — NextOS, MyClassboard, PrepAI already do this.
2. **AI doubt-solving chat** (24x7, contextual to syllabus, with teacher escalation) — Toppr Answr pioneered this.
3. **AI fee reminders on WhatsApp** (auto-detect overdue, send WhatsApp + SMS + parent call list) — Schoolites, Neera Infotech do single-channel; we can do multi-channel AI Employee.
4. **AI exam analysis** (subject-wise weakness detection, auto-recommend DPP topics) — Schoolites.
5. **AI homework checking** (OCR + LLM-grade subjective answers, teacher review queue) — Schoolites.
6. **AI timetable substitution** (auto-fill cancelled class with backup faculty) — Schoolites.
7. **Performance analytics with leaderboard + scholarship tracking** — Vedantu, Cuemath, Unacademy consumer pattern; rare on institute side.
8. **AI CRM auto-reply on WhatsApp** (admission enquiries answered by AI Employee R1 Receptionist 24x7) — Schoolites.
9. **DPP timers + digital notebook** (timed daily practice, auto-grading, integrated notes) — Classplus app has pieces of this.
10. **Branch/center franchise royalty accounting** — VheTM has this; missing from Classplus/Teachmint.
11. **Per-action ROI tracking for AI Employees** — unique to MindStack (F4 already implemented).
12. **Hybrid live classroom with auto-recordings** — Teachmint X, ClassIn; we should integrate a 3rd-party or build minimal version.

---

## 5. Current Scaffolding Inventory (MindStack codebase)

### 5.1 Prisma Models (`prisma/schema.prisma`, lines 10960-11057)

**`CoachingBatch`** (line 10960)
- Fields: `id, tenantId, name, course, startDate, endDate?, timing (e.g. "07:00-10:00"), maxStudents (default 30), teacherName?, status (active|completed|cancelled), createdAt, updatedAt`
- Relations: `tenant (Tenant)`, `students (CoachingStudent[])`, `attendance (CoachingAttendance[])`
- Constraints: `@@unique([tenantId, name, course])`, indexes on tenantId / course / status

**`CoachingStudent`** (line 10984)
- Fields: `id, tenantId, name, phone, email?, parentName?, parentPhone?, address?, courseName?, batchId?, enrollmentDate, status (active|completed|dropped), totalFees (Float, default 0), feesPaid (Float, default 0), notes?, createdAt, updatedAt`
- Relations: `tenant (Tenant)`, `batch (CoachingBatch?)`, `fees (CoachingFeeRecord[])`, `attendance (CoachingAttendance[])`
- Indexes on tenantId / batchId / status / courseName

**`CoachingFeeRecord`** (line 11014)
- Fields: `id, tenantId, studentId, amount, paymentDate, paymentMode (upi|cash|card|netbanking), installmentNumber (default 1), status (paid|pending|overdue), dueDate?, notes?, createdAt, updatedAt`
- Relations: `tenant (Tenant)`, `student (CoachingStudent)`
- Indexes on tenantId / studentId / status / paymentMode

**`CoachingAttendance`** (line 11037)
- Fields: `id, tenantId, studentId, batchId?, date, status (present|absent|late|excused), notes?, markedAt, createdAt`
- Relations: `tenant (Tenant)`, `student (CoachingStudent)`, `batch (CoachingBatch?)`
- Constraints: `@@unique([tenantId, studentId, date])` (one attendance row per student per day)
- Indexes on tenantId / studentId / batchId / date
- **⚠️ No API route exists for this model — orphaned schema.**

### 5.2 API Routes (`src/app/api/v1/coaching/`)

| Path | Methods | Purpose | Returns |
|---|---|---|---|
| `/api/v1/coaching/batches` | GET, POST | List batches (filters: course, status, search); create batch with tenant-unique name+course check | `{ batches, total, byCourse, byStatus }`; created batch with `_count.students` |
| `/api/v1/coaching/batches/[id]` | PATCH, DELETE | Update batch (incl. capacity-shrink validation against enrolled count); delete batch only if no students enrolled | `{ batch }` or `{ success: true }` |
| `/api/v1/coaching/students` | GET, POST | List students (filters: status, batchId, courseName, search incl. parent fields + batch name); create student with batch capacity check | `{ students, total, byStatus, byCourse, batches }`; created student with batch + `_count.fees` |
| `/api/v1/coaching/students/[id]` | GET, PATCH, DELETE | Get student with batch + last 50 fee records; update (incl. batch switch with capacity check); delete (cascades fees) | `{ student }` or `{ success: true }` |
| `/api/v1/coaching/fees` | GET, POST | List fee records (filters: status, studentId, paymentMode, search by student name/phone/parentName/notes); create fee record (auto-increments `student.feesPaid` when status=paid) | `{ fees, total, byStatus, byPaymentMode, collected, pending, overdue }`; created fee with student + batch |
| `/api/v1/coaching/fees/[id]` | PATCH, DELETE | Update fee with full paid↔pending↔overdue pipeline (auto-stamp paymentDate on mark-paid; adjusts `student.feesPaid` delta for amount changes); delete (decrements feesPaid if was paid) | `{ fee }` or `{ success: true }` |
| `/api/v1/coaching/dashboard` | GET | Aggregate dashboard — total/active students + batches, fees collected/pending/overdue, this-month collection, batches by course, students by status, fees by payment mode, upcoming overdue (next 30d), recent 8 paid fees, top 20 batches, total billed vs paid vs outstanding | `{ summary: {totalStudents, activeStudents, totalBatches, activeBatches, totalCollected, totalPending, totalOverdue, monthCollected, totalFeesBilled, totalFeesPaid, outstanding}, byStudentStatus, byBatchCourse, byBatchStatus, byFeeStatus, byPaymentMode, overdueRecords, recentFees, topBatches }` |

**All routes** require `ctx.tenant.businessType === "coaching"` (403 otherwise) and emit `logEvent` with `eventType` = `coaching_*_*` for audit trail.

### 5.3 `COACHING_CONFIG` proactive triggers (`src/lib/industry-proactive.ts`, line 838-896)

Registered in `INDUSTRY_CONFIGS["coaching"]` (line 969). 4 triggers wired:

**Daily actions (2):**
1. `coaching.fee_reminder` — cron `0 10 * * *` (10 AM daily), autonomy tier 1, category "reminder", audience = students with overdue fees. Template: *"Hi {studentName}, this is a reminder that your fee installment of ₹{amount} is overdue. Please pay at the earliest."*
2. `coaching.attendance_alert` — cron `0 18 * * *` (6 PM daily), autonomy tier 1, category "internal". Checks CoachingAttendance for students with <60% attendance in last 30 days → creates an internal insight proposal.

**Weekly actions (1):**
3. `coaching.weekly_batch_summary` — cron `0 10 * * 1` (10 AM every Monday), autonomy tier 1, category "insight". Aggregates batch enrollment + fee collection + attendance into a weekly InsightReport.

**Broadcast templates (1):**
4. `coaching.batch_announcement` — manual trigger, audience = all. Message template: *"New batch starting: {batchName} for {course} from {startDate}. Timing: {timing}. Limited seats — enroll now!"*

**Recommendation patterns (1):**
5. `coaching.fee_followup` — signalFields: `[CoachingFeeRecord.status, CoachingStudent.totalFees, CoachingStudent.feesPaid]`. Logic: For students where `feesPaid < totalFees * 0.5`, suggest a personal follow-up call to the parent.

### 5.4 UI Tab (`src/components/dashboard/tabs/coaching-tab.tsx`, 1,549 lines)

- **Header**: branded "Coaching Institute Operations" with **Load demo data** button (seeds 5 batches + 15 students + 28 fee records).
- **Stat cards**: Total Students / Active Batches / Fees Collected / Pending+Overdue.
- **Revenue detail cards**: Total Billed / Collected / Outstanding (with month-collected + billed-paid %).
- **Fee Collection Pipeline**: 3-stage visual (paid → pending → overdue) with count + amount per stage.
- **Tabs (3)**: Students (grouped by batch with capacity %, fee progress bar, status badge), Batches (cards with capacity bar), Fees (records with status/mode/installment#/due-date, quick status buttons).
- **Dialogs (5)**: `StudentDialog` (add/edit with auto-pick batch by course), `BatchDialog`, `FeeDialog`, `FeeDetailDialog` (quick-status-actions), `StudentDetailDialog` (fee progress + parent contact + notes).
- **Domain constants**: 6 courses (JEE Main, JEE Advanced, NEET, CET, Foundation 11th, Foundation 10th) with color tags; 5 batch timings; status labels/icons/colors for students, batches, fees, payment modes.
- **Demo data**: 5 batches (JEE Morning A, NEET Regular A, JEE Evening B, CET Crash Course, NEET Repeaters) + 15 students (3 completed + 1 dropped) + 28 fee records covering 1-3 installments each with paid/pending/overdue mix.

### 5.5 AI Employee wiring for coaching

- `src/lib/ai-employee/configs.ts`: All 7 roles (R1-R7) include `"coaching"` in their `industries` array.
- `src/lib/ai-employee/vertical-dispatchers.ts` (line 150): `getStockLevels()` dispatches coaching through the generic `InventoryItem` table (because coaching currently re-uses the inventory model — there is no dedicated coaching stock module).
- `src/lib/ai-employee-roles.ts`: `getRolesForIndustry("coaching")` returns all 7 roles (R1-R7).

### 5.6 Other codebase mentions of "coaching"

- `src/lib/copilot/context-builder.ts`, `src/lib/copilot/agent-loop.ts`, `src/lib/copilot/tool-handlers.ts`, `src/lib/copilot/llm-judge.ts`: pass-through references in the Copilot infrastructure (businessType === "coaching" checks in shared code paths).
- `src/app/api/v1/copilot/approvals/[id]/approve/route.ts`: approval workflow has coaching in the allowed businessType list.
- No coaching-specific Copilot tools exist (no `coaching.list_batches`, `coaching.create_fee`, etc.) — Copilot tools are currently vertical-neutral with salon/restaurant/medical/etc. specific tools only.

---

## 6. Gaps vs Industry Standard (15 missing modules)

Comparing the current scaffolding against the 18 table-stakes + 12 modern differentiators:

| # | Gap | Industry reference |
|---|---|---|
| 1 | **Attendance API** — model exists but no CRUD endpoints, no UI tab, no parent auto-notify | Classplus, Teachmint, Fedena, Smart Classes |
| 2 | **Exams + Test Series + Mock Tests** — no model, no API, no UI | Classplus, Toppr, NextOS, EISdigital |
| 3 | **DPP (Daily Practice Problems) with timers** — no model | Classplus, Toppr |
| 4 | **Video lecture streaming / recorded content library** — no model, no upload, no streaming | Classplus, Toppr, EISdigital LMS module |
| 5 | **Live virtual classroom** — no integration (no Jitsi/Zoom/ClassIn adapter) | ClassIn, Teachmint X, Proctur |
| 6 | **Parent app / portal with OTP login** — parent info captured on student, but no separate auth + portal | Classplus, Fedena Connect |
| 7 | **Faculty / staff management** — no model (Faculty, FacultySubject, FacultyBatch, FacultyLeave) | Fedena HR module, Bitotechnologies staff module |
| 8 | **Payroll + salary + leave management for faculty** — no model | Fedena, EISdigital Account-Expenditure |
| 9 | **Multi-branch / center / franchise management** — single-tenant only; no Center / Branch model | Proctur, Classities, VheTM, Educase, ZenoxERP |
| 10 | **Admission enquiry CRM** (lead capture, source, followup history, conversion %) — no model | Smart Classes, Bitotechnologies, Vacademy |
| 11 | **AI exam paper generation** — no AI tool, no question bank | NextOS, MyClassboard, PrepAI, Vega |
| 12 | **AI doubt-solving chat** — no chat model, no AI tool | Toppr Answr, Classplus |
| 13 | **Performance analytics** (student-wise, batch-wise, subject-wise, rank, leaderboard) — no analytics table | Result Arena, TuitionPlus, LogicResearchLabs |
| 14 | **Scholarship tracking + leaderboard** — no model | Vedantu, Cuemath, Unacademy |
| 15 | **Fee GST invoices + refund handling + late-fee automation** — basic installment tracking exists; no GST, no refund, no auto late-fee escalation | IgniterApp (fee+GST), EISdigital reminder system |
| 16 | **WhatsApp-native fee reminders** — COACHING_CONFIG creates AiActionProposal, but no WhatsApp template dispatcher for coaching fee reminders wired into the actual channel layer | Schoolites, Neera Infotech, Vacademy |
| 17 | **Timetable / class schedule generation** — batch timing is a free-text string, no clash-detection, no per-day schedule | Fedena automated timetable, IndiaMART institute ERP |
| 18 | **Homework / assignment + study material + digital notebook** — no model | Classplus, Toppr, ClassPro |
| 19 | **Report cards / marksheet generation** — no ExamResult model | Fedena report cards, Teachmint X |
| 20 | **Branded white-label mobile app for the institute** — web-only currently | Classplus, Proctur branded apps |
| 21 | **Online fee payment gateway integration** (Razorpay/PayU) — only manual paymentMode tagging | Classplus, Teachmint, Vacademy |
| 22 | **Copilot coaching-specific tools** — no `coaching.*` tool slugs (only salon/restaurant/etc.) | MindStack Copilot tool catalogue has 86+ tools; 0 for coaching |
| 23 | **Branch royalty accounting** (for franchise model) | VheTM |
| 24 | **OTP-based parent WhatsApp login** — capture only | Classplus parent app |

---

## 7. Recommended Scope for the Coaching ERP Build

A pragmatic v1 ERP that closes the **academic** gap (the part Classplus dominates) and leans into MindStack's unique **AI Employee + WhatsApp** edge, without trying to rebuild ClassIn's live classroom or Kajabi's creator economy:

1. **Phase 1 (academic core):** Add Attendance CRUD API + UI tab; add Exam / TestSeries / DPP models + APIs + UI; add Performance + Rank + Subject-wise analytics dashboard; add Report Card generation; add ExamResult + Marksheet; add Scholarship tracking + Leaderboard models.
2. **Phase 2 (operations core):** Add Faculty / Staff + Payroll + Leave models + APIs + UI; add Admission Enquiry CRM (lead, source, followup, conversion); add Multi-branch + Center model (per-branch P&L); add Timetable model with clash-detection; add Fee GST invoice + refund + late-fee automation; integrate Razorpay for online fee payment; integrate a 3rd-party video/streaming provider (Vimeo OTT / Mux) for recorded lectures.
3. **Phase 3 (AI edge — differentiators):** Build Copilot tools for coaching (`coaching.list_batches`, `coaching.create_fee`, `coaching.mark_attendance`, `coaching.generate_dpp`, `coaching.send_fee_reminder`, `coaching.generate_report_card`); wire 4-5 coaching-specific AI Employee triggers into the WhatsApp channel layer (not just AiActionProposal); add AI exam paper generation tool; add AI doubt-solving chat (RAG over DPP content + question bank); add AI performance insight generator; add parent OTP WhatsApp login via the existing channels layer.
4. **Phase 4 (defensibility):** White-label institute branding, branch royalty accounting for franchise model, multi-language DPP/test-series content (Hindi/English/regional), and full per-action ROI tracking wired into the AI Employee dashboard for coaching.

**Build order rationale:** Phase 1 closes the biggest "this isn't a coaching ERP" gap (no academic modules). Phase 2 closes the "this isn't an ERP" gap (no HR/payroll/CRM/multi-branch). Phase 3 is where MindStack's AI Employees + WhatsApp edge produces features no Indian competitor has done well. Phase 4 is the moat.

---

## 8. Source Index (URLs cited)

| Platform | URL(s) |
|---|---|
| Classplus | https://classplusapp.com · https://apps.apple.com/app/classplus · https://allcoaching.in/classplus-pricing · https://www.softwaresuggest.com · https://www.softwareadvice.com · https://www.g2.com · https://play.google.com/store/apps/details?id=my.classroom.app |
| Teachmint | https://www.teachmint.com · https://www.teachmint.com/fee-management-software · https://www.teachmint.com/features · https://blog.teachmint.com · https://softwarefinder.com · https://elearningindustry.com/elearning-software |
| ClassIn | https://www.classin.com · https://apps.apple.com · https://www.educationtechnologyinsights.com · https://www.getapp.sg · https://www.eschoolnews.com |
| TalentLMS / Teachable / Thinkific / Kajabi | https://www.talentlms.com · https://www.talentlms.com/features/gamification-lms · https://help.talentlms.com · https://www.thinkific.com · https://www.learnworlds.com · https://www.ruzuku.com · https://www.e-learningpartners.com · https://saassleuth.com · https://app.unilink.us · https://pickthatcourse.com |
| Fedena | https://fedena.com · https://fedena.com/feature-tour · https://www.featuredcustomers.com/vendor/fedena · https://apps.apple.com · https://elearningindustry.com · https://actifit.io |
| Toppr | https://play.google.com/store/apps/details?id=com.toppr.toppr_ask · https://ask-toppr.appstor.io · https://www.bwdisrupt.com · https://www.softwaresuggest.com · https://www.scribd.com |
| Vidyakul | https://play.google.com/store/apps/details?id=com.vidyakul · https://vidyakul.com/live-course-profile · https://www.mediainfoline.com/education |
| Byju's / Unacademy | https://unacademy.com · https://www.findmyguru.com/compare/unacademy-vs-byjus · https://www.scribd.com |
| Vedantu / WhiteHat Jr / Cuemath | https://www.vedantu.com · https://sourceforge.net/software/compare · https://slashdot.org · https://www.businesswire.com · https://www.educba.com/cuemath-review · https://www.upeducators.com |
| Smart Classes | https://smartclasses.in · https://www.capterra.ie |
| EduBrite / EduBirdie / EduBridger / Edubricz | https://edubirdie.com · https://www.accuratereviews.com/edubrite-review · https://elearningindustry.com/elearning-software · https://edubridger.com/features · https://apps.apple.com/app/edubricz-student-app |
| MySmartClass | https://apps.apple.com |
| Proctur | https://proctur.com · https://proctur.com/blog/coaching-erp-software · https://proctur.com/Solutions · https://www.nexterp.in/blog |
| EISdigital | https://eisdigital.com · https://eisdigital.com/eis-release-summary · https://eisdigital.com/coaching-institute-software-edtech |
| NextOS | https://www.nextos.in · https://www.nextos.in/coaching-institute-erp-software · https://www.nextos.in/coaching-erp-software |
| ClassPro | https://blog.classpro.in |
| Igniter | https://www.igniterapp.com |
| InstiCloud | https://insti.cloud/features |
| Bitotechnologies | https://bitotechnologies.com |
| Vacademy | https://vacademy.io |
| Classities (Franchise ERP) | https://classities.com/Solutions |
| VheTM | https://vhetm.com/Solutions |
| Educase | https://educase.io |
| ZenoxERP | https://zenoxerp.com/franchisee-management-software |
| AI Question Paper Generator | https://www.myclassboard.com · https://www.prepai.io · https://ai.kpomservices.com · https://www.myvega.ai |
| AI-native school software | https://schoolites.com |
| WhatsApp automation | https://neerainfotech.com |
| Performance analytics | https://www.resultarena.com/features/performance-analytics · https://tuitionplus.co.in/student-performance-tracking · https://logicresearchlabs.com/student-performance-analytics · https://www.xbyteanalytics.com/case-study/academic-performance-analytics-dashboard |
| IndiaMART coaching ERP | https://www.indiamart.com |

---

*End of RESEARCH.md. See `worklog.md` for the appended task summary.*
