# Salon ERP — Backup Summary

Built by combining patterns from 3 open-source repos:
1. clawnify/open-salon — day calendar with staff columns + packLanes overlap algorithm
2. SGrappelli/pronto — WhatsApp templates + inventory + low-stock alerts
3. iancorral/Tangible — availability algorithm + cancellation flow + revenue metrics

## Files Included

### Backend (src/lib/)
- `salon-scheduling.ts` — Day calendar + availability + bookAppointment + cancelAppointment + restoreAppointment + packLanes overlap algorithm
- `salon-notifications.ts` — 5 WhatsApp templates (confirm, reminder_2h, thankyou, reactivation, birthday) + owner notifications + low-stock alerts + cron sweep
- `salon-revenue.ts` — Week/month period resolver + 5-bucket revenue dashboard (CASH/UPI/CARD/PENDING/FREE) + top stylists + top services + daily chart

### API Routes (src/app/api/v1/salon/)
- `calendar/route.ts` — GET day calendar with stylists + appointments (lanes) + blocked slots (lanes)
- `availability/route.ts` — GET available slots for service+stylist+date
- `appointments/route.ts` — POST with conflict check + auto-trigger WhatsApp confirmation + owner notification + honeypot
- `appointments/[id]/route.ts` — GET + PATCH (cancel/restore/complete flows) + DELETE
- `blocked-slots/route.ts` + `[id]/route.ts` — GET/POST/DELETE for stylist time blocks
- `products/route.ts` + `[id]/route.ts` + `[id]/stock-movement/route.ts` — full product CRUD + stock movement ledger + auto low-stock trigger
- `customers/route.ts` + `[id]/route.ts` — pronto-style CRM with auto-create on booking
- `work-schedules/route.ts` + `[id]/route.ts` — per-stylist weekly schedule (Mon-Sun, with lunch break)
- `revenue/route.ts` — Tangible-style week/month metrics
- `notifications/route.ts` — audit log of all notifications
- `cron/notify/route.ts` — 4 sweeps: reminder_2h, thankyou, reactivation, birthday

### Frontend
- `src/components/salon/salon-day-calendar.tsx` — open-salon-style day grid with staff columns + 30-min slot click targets + lunch break overlay + packLanes overlap layout
- `src/components/salon/salon-cancellation-modal.tsx` — Tangible-style cancellation modal with reason selection
- `src/components/salon/salon-revenue-dashboard.tsx` — Week/month selector + 4 stat cards + payment buckets + daily chart + top stylists/services
- `src/components/dashboard/tabs/salon-tab.tsx` — Added 6 new sub-views: Calendar, Revenue, Customers, Schedule, Inventory, Notifications (existing Services, Stylists, Appointments retained)

### Schema (prisma/schema.prisma)
Extended salon models:
- `SalonService` — added `consumesProductId`, `consumesQuantity` (service consumes product)
- `SalonStylist` — added `color`, `leavesJson`
- `SalonAppointment` — added `customerId`, `customerEmail`, `endsAt`, `allowConflict`, `identifier` (APT-YYYY-NNNN), 7 lifecycle timestamps, `paymentStatus`, `paymentMode`, `paidAmount`
- NEW: `SalonAppointmentService` — multi-service per appointment (open-salon style)
- NEW: `SalonAppointmentNote` — note log per appointment
- NEW: `SalonCustomer` — pronto-style CRM (birthday, lifetimeValue, lastVisitAt, preferredStylistId)
- NEW: `SalonProduct` — pronto-style inventory with lowStockThreshold + reorderQty
- NEW: `SalonStockMovement` — audit ledger for stock in/out/adjustment
- NEW: `SalonBlockedSlot` — open-salon-style time blocks (lunch, holiday, training, recurring)
- NEW: `SalonWorkSchedule` — Tangible-style per-stylist weekly schedule with lunch break
- NEW: `SalonNotificationLog` — dedup gate for cron + audit trail (unique on refId+type+channel)

## E2E Test Results (all passed)
- ✓ Auth + tenant verified (GlowUp Salon)
- ✓ Calendar returns stylists + appointments (with lanes) + blocked slots (with lanes)
- ✓ Availability: 16 slots returned for 9 AM-9 PM day with 30-min grid + lunch break exclusion + 30-min buffer
- ✓ Booking creates APT-2026-0002 with auto-generated identifier
- ✓ Conflict detection: correctly rejected double-booking with actionable error message
- ✓ Cancellation: captures reason + cancelledAt + fires owner cancel notification
- ✓ Revenue dashboard: week period label + 5 buckets + daily chart + top stylists + top services
- ✓ Cron sweep: birthday greeting fired for Test Birthday Customer (their birthday today)
- ✓ Notification audit log: 4 entries recorded (confirm, owner_new_booking, owner_cancel, birthday)

## Production Deployment
- WhatsApp templates #2/#3/#4 require Meta pre-approval (Message Templates in Meta Business Manager)
- Template #1 (booking confirmation) rides free within 24h session window
- Cron: hit `GET /api/v1/salon/cron/notify?secret=$SALON_CRON_SECRET` every 15 min via external scheduler
- Set `SALON_CRON_SECRET` env var to auth the cron endpoint

## Verification
- Lint clean (0 errors, 0 warnings)
- E2E API tests all pass
- All 9 new Prisma models + 7 schema extensions applied to DB
- 11 new API routes added (calendar, availability, blocked-slots, products, customers, work-schedules, revenue, notifications, cron/notify)
