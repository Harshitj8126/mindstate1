# Real Estate CRM — Blueprint & Implementation Log

## Phase 0: Architecture Summary

### What Already Exists (Reuse Map)

| Component | File(s) | Status |
|---|---|---|
| CrmLead model | prisma/schema.prisma | ✅ Basic (name, phone, budget, source, status, score) |
| CrmProperty model | prisma/schema.prisma | ✅ Basic (title, type, price, location, RERA) |
| CrmPropertyInterest | prisma/schema.prisma | ✅ Lead→Property junction |
| CrmSiteVisit | prisma/schema.prisma | ✅ Basic (leadId, propertyId, scheduledAt, status) |
| CrmFollowUp | prisma/schema.prisma | ✅ Basic (leadId, type, scheduledAt, status) |
| CRM API routes | src/app/api/v1/crm/ | ✅ leads, properties, site-visits, follow-ups, dashboard |
| CRM capture | src/lib/crm-capture.ts | ✅ LLM extraction from conversations |
| Lead scoring | src/lib/lead-scoring.ts | ✅ 8-factor 0-100 score |
| CRM tab UI | src/components/dashboard/tabs/crm-tab.tsx | ✅ 640 lines |
| Invoice engine | src/lib/invoice-engine.ts | ✅ Universal GST invoices |
| GST config | src/lib/gst-config.ts | ✅ Real estate: 1%/5%/12%/18%, RCM |
| WhatsApp service | src/lib/whatsapp-service.ts | ✅ sendMessage, templates |
| Campaign engine | src/lib/campaign-engine.ts | ✅ Broadcast + drip |
| AI Employee | src/lib/ai-employee-*.ts | ✅ 6 roles + event bus + agent loop |
| Document extraction | src/lib/document-extraction.ts | ✅ OCR + text extraction |
| Razorpay service | src/lib/razorpay-service.ts | ✅ Payment links |

### What's Missing (Gaps to Build)

1. **Pipeline/Stages** — CrmLead has a flat `status` string; needs a proper pipeline with stages, stage transitions, lost reasons
2. **Contact types** — CrmLead is buyer-only; needs seller, tenant, landlord, investor, broker as contact types
3. **Project hierarchy** — CrmProperty is flat; needs Project → Tower/Wing → Floor → Unit hierarchy
4. **Cost sheets** — No model for project pricing with all charges (GST, stamp duty, registration)
5. **Booking/Sale** — No model for booking form, token amount, allotment, agreement
6. **Payment plans** — No model for milestone-linked, time-linked, or custom payment schedules
7. **Demand letters + receipts** — No model for demand letter generation + payment receipt tracking
8. **Brokers/Channel partners** — No model for broker onboarding, KYC, commission slabs, attribution, payout
9. **Rentals** — No model for leases, rent schedules, deposits, owner statements
10. **Post-sales** — No model for construction progress, snag/service requests, handover
11. **Communication log** — No per-contact/per-deal conversation timeline with call logging
12. **Automation rules** — No trigger/condition/action rule builder
13. **AI matching** — No buyer-to-inventory matching engine
14. **Analytics** — Only basic dashboard; needs funnel, source ROI, agent performance, collections

## Phase 2: Blueprint — 9 Vertical Slices

### Slice 1: Leads/Contacts Pipeline + Tasks
**New models:** CrmPipelineStage, CrmLeadStageHistory, CrmContact (extends CrmLead with contact types), CrmActivity
**New API routes:** /crm/pipeline/stages, /crm/leads/[id]/stage, /crm/activities, /crm/contacts
**Reuse:** CrmLead (extend), CrmFollowUp (extend to CrmActivity), lead-scoring.ts

### Slice 2: Projects/Inventory/Listings
**New models:** CrmProject, CrmProjectBlock, CrmProjectUnit, CrmCostSheet, CrmCostSheetItem, CrmInventoryHold
**New API routes:** /crm/projects, /crm/projects/[id]/units, /crm/projects/[id]/cost-sheets, /crm/inventory/holds
**Reuse:** CrmProperty (for resale/rental listings), gst-config.ts (real estate GST rules)

### Slice 3: Site Visits
**Extend:** CrmSiteVisit (add agentId, confirmedAt, checkedInAt, checkedOutAt, feedback, rating, outcome, rescheduledFrom)
**New API routes:** /crm/site-visits/[id]/check-in, /crm/site-visits/[id]/feedback
**Reuse:** WhatsApp service for confirmations/reminders, AI Employee R1 (Receptionist) for scheduling

### Slice 4: Booking/Cost Sheets/Payment Plans/Receipts
**New models:** CrmBooking, CrmPaymentPlan, CrmPaymentScheduleItem, CrmDemandLetter, CrmPaymentReceipt
**New API routes:** /crm/bookings, /crm/bookings/[id]/payment-schedule, /crm/bookings/[id]/demand-letters, /crm/bookings/[id]/receipts
**Reuse:** invoice-engine.ts (for GST-compliant booking receipts), razorpay-service.ts (for token payment)

### Slice 5: Brokers and Commissions
**New models:** CrmBroker, CrmCommissionSlab, CrmLeadAttribution, CrmCommissionAccrual, CrmCommissionPayout
**New API routes:** /crm/brokers, /crm/brokers/[id]/commissions, /crm/brokers/[id]/payouts, /crm/lead-attributions
**Reuse:** Universal invoice (for commission invoices with TDS), approval-workflow.ts (for commission approval)

### Slice 6: Communication and Automation
**New models:** CrmCommunicationLog, CrmAutomationRule, CrmAutomationAction
**New API routes:** /crm/communications, /crm/automations
**Reuse:** WhatsApp service, campaign-engine.ts, reminder-engine.ts, AI Employee event bus

### Slice 7: AI Assistance
**New models:** CrmAiInsight, CrmAiPropertyMatch
**New API routes:** /crm/ai/insights, /crm/ai/property-match
**Reuse:** AI Employee roles (R2 Sales Associate for matching, R6 Customer Support for lead qualification)

### Slice 8: Analytics
**Extend:** /crm/dashboard (add funnel, source ROI, agent performance, collections, inventory velocity)
**Reuse:** salon-revenue.ts pattern for period-based analytics

### Slice 9: Rentals, Post-Sales, Integrations
**New models:** CrmLease, CrmRentSchedule, CrmConstructionUpdate, CrmServiceRequest
**New API routes:** /crm/leases, /crm/leases/[id]/rent-schedules, /crm/construction-updates, /crm/service-requests
**Reuse:** AI Employee R5 (Operations Manager) for post-sales, reminder-engine.ts for rent reminders
