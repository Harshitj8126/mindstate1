# Auto Service ERP — Phase 2 + Phase 3 Prompts

## Phase 2 — AI-Powered Auto Service (~3,000 LOC, 4 weeks)

### Goal: Add AI features to the Auto Service ERP

### Lib files (3 new)
1. `src/lib/auto-erp/auto-ai-tools.ts` (~300 LOC) — AI tools for the agent registry:
   - `tool_search_vehicles` — search by reg/owner/phone
   - `tool_get_vehicle_history` — full service timeline
   - `tool_create_booking` — NL booking ("book Swift MH12 AB 1234 for tomorrow 10 AM")
   - `tool_create_estimate` — NL estimate creation
   - `tool_check_due_services` — vehicles due for service
   - `tool_get_job_status` — job card status lookup
2. `src/lib/auto-erp/voice-booking-service.ts` (~200 LOC) — voice service booking via Z.AI ASR:
   - `parseVoiceBooking(tenantId, audioBase64)` — ASR → NL parse → createBooking
   - `confirmVoiceBooking(tenantId, bookingId)` — TTS confirmation call
3. `src/lib/auto-erp/diagnosis-suggest-service.ts` (~200 LOC) — AI diagnosis suggestions:
   - `suggestDiagnosis(tenantId, vehicleId, complaints)` — LLM suggests likely causes based on vehicle make/model + complaint text
   - `suggestParts(tenantId, vehicleId, diagnosis)` — LLM suggests parts needed based on diagnosis

### API routes (8 new)
- POST /api/v1/auto/ai/parse-voice-booking — voice → booking
- POST /api/v1/auto/ai/suggest-diagnosis — AI diagnosis suggestions
- POST /api/v1/auto/ai/suggest-parts — AI parts suggestions
- POST /api/v1/auto/ai/create-booking-nl — NL booking creation
- POST /api/v1/auto/ai/create-estimate-nl — NL estimate creation
- GET /api/v1/auto/ai/due-services — vehicles due for service
- GET /api/v1/auto/ai/vehicle-history/[vehicleId] — service timeline
- POST /api/v1/auto/ai/job-status — job status lookup

### Dashboard tab additions
- "AI Assistant" sub-tab in auto-tab.tsx — NL command bar for garage owners
- Voice booking button in the Bookings sub-tab

### Tests (10 scenarios)
1. Voice booking parse + creation
2. AI diagnosis suggestion for engine noise complaint
3. AI parts suggestion for brake squeal diagnosis
4. NL booking creation ("book Swift MH12 for tomorrow 10 AM")
5. NL estimate creation
6. Due services query
7. Vehicle history query
8. Job status query
9. AI tool registry integration (search_vehicles, create_booking)
10. End-to-end: voice booking → confirm → start service → AI diagnosis → AI parts → complete → deliver

## Phase 3 — Advanced Auto Service (~2,000 LOC, 3 weeks)

### Goal: Advanced features for multi-bay garages + customer-facing portal

### Lib files (3 new)
1. `src/lib/auto-erp/bay-optimizer-service.ts` (~200 LOC) — optimize bay assignment:
   - `optimizeBayAssignment(tenantId)` — assigns pending job cards to available bays based on vehicle type + bay type + estimated time
   - `getBayUtilization(tenantId, dateRange)` — utilization % per bay
2. `src/lib/auto-erp/service-report-service.ts` (~200 LOC) — PDF service report:
   - `generateServiceReport(tenantId, jobCardId)` — creates a PDF with job card details + work done + parts + costs + vehicle info + next service due
   - `emailServiceReport(tenantId, jobCardId, email)` — emails the PDF to customer
3. `src/lib/auto-erp/customer-portal-service.ts` (~200 LOC) — customer-facing API:
   - `getCustomerVehicles(phone)` — list vehicles by phone
   - `getCustomerServiceHistory(phone)` — full service history across vehicles
   - `getCustomerUpcomingServices(phone)` — upcoming due services
   - `bookServiceFromPortal(phone, vehicleId, date, slot)` — customer self-service booking

### API routes (8 new)
- POST /api/v1/auto/bays/optimize — optimize bay assignment
- GET /api/v1/auto/bays/utilization — bay utilization report
- POST /api/v1/auto/reports/service-report/[jobCardId] — generate PDF
- POST /api/v1/auto/reports/service-report/[jobCardId]/email — email PDF
- GET /api/v1/auto/portal/vehicles — customer portal (query: phone)
- GET /api/v1/auto/portal/history — customer service history (query: phone)
- GET /api/v1/auto/portal/upcoming — upcoming services (query: phone)
- POST /api/v1/auto/portal/book — customer self-service booking

### Dashboard tab additions
- Bay utilization chart in Reports sub-tab
- Service report download button in Job Card detail dialog

### Tests (8 scenarios)
1. Bay optimization assigns 3 jobs to 3 bays optimally
2. Bay utilization report shows 80% utilization
3. Service report PDF generation
4. Service report email
5. Customer portal: list vehicles by phone
6. Customer portal: service history
7. Customer portal: upcoming services
8. Customer portal: self-service booking
