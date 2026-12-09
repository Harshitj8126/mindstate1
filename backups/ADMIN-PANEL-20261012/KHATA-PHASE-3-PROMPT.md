# Khata System — Phase 3 Implementation Prompt
## Analytics + Dashboard Analytics + Segment + R1 Settlement

> **Source PRD:** `/home/z/my-project/backups/ADMIN-PANEL-20261012/KHATA-SYSTEM-PRD.md` — read sections 3.5, 3.7, 5.6 before starting.
> **Previous phase:** Phase 2 built monthly billing + payment reminders.
> **Estimated effort:** 1-2 weeks, ~500 LOC, ~30 test assertions.
> **Goal:** Build the khata analytics service (total outstanding, collection rate, aging, top holders, monthly trend), add Overview + Analytics sub-tabs to the dashboard, add "khaata" segment to the segmentation engine, and wire R1 for WhatsApp-based khata settlement ("I want to pay my khata").

---

## MISSION

Phase 2 sends bills + reminders. But the owner has no analytics — no way to see the total outstanding, the collection rate, which customers are overdue, or the aging breakdown. And the customer can't settle their khata via WhatsApp (they have to go to the store or use the dashboard). This phase closes those gaps.

---

## STEP 1 — Khata Analytics Service

Create `src/lib/kirana/khata-analytics-service.ts`:

Functions:
- `getKhataOverview({ tenantId })` — summary cards: total outstanding (sum khaataBalance > 0), total credit extended (sum creditLimit), credit utilization %, active khata holders count, overdue count, collection rate this month
- `getKhataAging({ tenantId })` — outstanding amounts grouped by days since last payment: 0-7d, 8-15d, 16-30d, 30+d
- `getTopKhataHolders({ tenantId, limit })` — top N customers by khaataBalance
- `getMonthlyTrend({ tenantId, months })` — outstanding at end of each month for the last N months (from KhataBill.closingBalance)
- `getCollectionRate({ tenantId, month })` — (total payments) / (opening balance + total purchases) for the month

---

## STEP 2 — API Route

- `GET /api/v1/kirana/khata/analytics?period=month&month=2026-10` — returns overview + aging + top holders + monthly trend + collection rate

---

## STEP 3 — Dashboard: Overview + Analytics Sub-tabs

Add to `src/components/dashboard/tabs/kirana-tab.tsx`:

**Overview sub-tab:**
- 6 summary cards: Total Outstanding, Total Credit Extended, Utilization %, Active Holders, Overdue Count, Collection Rate
- Fetch from `GET /api/v1/kirana/khata/analytics`

**Analytics sub-tab:**
- Aging chart (bar chart: 0-7d, 8-15d, 16-30d, 30+d buckets)
- Monthly trend (line chart: outstanding over last 12 months)
- Top khata holders (table: top 10 by balance)
- Collection rate trend (line chart: last 6 months)

---

## STEP 4 — "khaata" Segment

Modify `src/lib/segmentation-engine.ts`:
- Add "khaata" to `DEFAULT_SEGMENTS`
- Auto-assign when `Customer.khaataStatus === "active"` AND `khaataBalance > 0`
- Add to `triggerSegmentActions`: if segment="khaata" AND khaataBalance > 80% of creditLimit → generate a "collection nudge" proposal (R1 sends a gentle reminder)

---

## STEP 5 — R1 Khata Settlement Flow

Modify `src/lib/r1-receptionist/order-rule.ts` + `conversation-manager.ts`:
- Add "khata_payment" to the intent detector (triggered by "I want to pay my khata", "settle my khata", "pay my due", "pay my credit")
- New handler `handleKhataSettlement`:
  1. Look up the customer's khaataBalance
  2. If balance = 0: "You don't have any outstanding khata balance. 🎉"
  3. If balance > 0: "Your khata balance is ₹X. How much would you like to pay?
     [Buttons: Full (₹X), Partial]"
  4. Customer taps "Full" → generate UPI link for the full amount → send → on payment webhook, settleDue
  5. Customer taps "Partial" → "How much would you like to pay? Reply with the amount."
  6. Customer sends amount → generate UPI link → send → on payment webhook, settleDue
- Payment webhook: when a UPI payment is captured AND the order's paymentMethod is "khata_settlement", call `settleDue` from `kirana-customer-ledger.ts` + send confirmation: "✅ Payment received! ₹X. Your new khata balance: ₹Y"

---

## STEP 6 — Tests

Create `tests/khata-phase-3.test.ts`:
- getKhataOverview returns the correct shape
- getKhataOverview returns 0 for a tenant with no khata
- getKhataAging groups by days since last payment
- getTopKhataHolders returns top N by balance
- getMonthlyTrend reads from KhataBill.closingBalance
- getCollectionRate computes (payments / (opening + purchases))
- "khaata" segment exists in DEFAULT_SEGMENTS
- handleKhataSettlement with balance=0 returns "no outstanding"
- handleKhataSettlement with balance>0 offers Full/Partial buttons
- API route exists (analytics)
- Dashboard references analytics

Total: ~10 scenarios, ~30 assertions.

---

## CRITICAL — Do Not
1. Do NOT show analytics for non-retail tenants.
2. Do NOT leak one customer's khata data in the analytics (aggregate only).
3. Do NOT auto-suspend from the segment action — only generate a proposal for the owner to review.
4. Do NOT allow khata settlement if khaataStatus is "suspended" — the customer must pay via UPI directly (not through the khata settlement flow).

---

**END OF PHASE 3 PROMPT — END OF ALL 4 KHATA SYSTEM PHASE PROMPTS**
