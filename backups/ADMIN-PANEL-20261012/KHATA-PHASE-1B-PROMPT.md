# Khata System — Phase 1B Implementation Prompt
## Online Khata Payment (Checkout + R1 Integration) + Dashboard Holders

> **Source PRD:** `/home/z/my-project/backups/ADMIN-PANEL-20261012/KHATA-SYSTEM-PRD.md` — read sections 3.2, 5.1, 5.2 before starting.
> **Previous phase:** Phase 1A created KhataRequest + KhataBill models + Customer.khaataStatus + Tenant.khaataEnabled + khata-request-service.ts.
> **Estimated effort:** 2-3 weeks, ~1,200 LOC, ~45 test assertions.
> **Goal:** Add "khata" as a payment method to the ASSET checkout flow + R1 WhatsApp order flow. When a customer says "I want 2kg jeera rice" + picks "Khata" as payment, R1 checks the credit limit + places the order on credit + writes a CustomerLedgerEntry. The dashboard shows all khata holders with balances + credit limits + status.

---

## MISSION

Phase 1A built the khata request/approval flow. Now we need to let customers actually USE their khata when ordering online. The existing `initiateCheckout` in `checkout-service.ts` only handles UPI/card/COD/wallet. The R1 order flow (`order-rule.ts:askForPaymentMethod`) only offers UPI + COD. Both need a "Khata" option.

This phase:
1. Adds a "khata" branch to `initiateCheckout` — skips Razorpay, directly creates the order + writes the ledger
2. Adds `processKhataPayment` to the R1 order flow — checks credit limit, places order on credit
3. Adds "Khata" button to `askForPaymentMethod` (conditional on khaataStatus="active")
4. Writes CustomerLedgerEntry (type="sale", referenceType="MarketplaceOrder") for online khata orders
5. Adds khata holder management API routes (list, detail, credit-limit update, suspend, reactivate)
6. Adds "Khata Holders" sub-tab to the dashboard

---

## STEP 1 — Checkout Service: "khata" Branch

Modify `src/lib/checkout-service.ts:initiateCheckout`:
- Add `paymentMethod: "khata"` as a valid input
- New branch: skip Razorpay/COD, directly create the MarketplaceOrder with `paymentStatus: "khata_pending"`, `orderState: "confirmed"` (the order is immediately confirmed — the shop owes the customer the goods, the customer owes the shop the money)
- After creating the order: call `logCustomerLedgerEntry` from `kirana-customer-ledger.ts` with `type: "sale"`, `amount: grandTotalPaise/100` (positive = owes more), `referenceType: "MarketplaceOrder"`, `referenceId: order.id`
- Before creating the order: call `checkCreditLimit` from `kirana-customer-ledger.ts` — if `wouldExceed`, throw an error with the available credit + current balance

---

## STEP 2 — R1 Order Flow: processKhataPayment

Modify `src/lib/r1-receptionist/order-rule.ts`:
- In `askForPaymentMethod`: add a "Khata" button if the customer has `khaataStatus="active"`. Load the customer's khata status via `getKhataStatus` from `khata-request-service.ts`.
- New function `processKhataPayment`:
  1. Load the customer's khata status (khaataBalance, creditLimit, khaataStatus)
  2. Check if `khaataStatus === "active"` — if not, offer to create a khata request
  3. Check if `khaataBalance + grandTotal <= creditLimit` — if not, tell the customer the limit
  4. Call `initiateCheckout` with `paymentMethod: "khata"`
  5. Send confirmation: "✅ Order placed on khata! Order #ORD-2026-0042. Your khata balance: ₹X (limit: ₹Y)"
- In `continueOrderFlow`: add routing for `pay_khata:<cartId>` interactive reply

---

## STEP 3 — Khata Holder Management API Routes

Create under `src/app/api/v1/kirana/khata/`:
- `GET /holders` — list all customers with khaataStatus != "none" (active/suspended/overdue). Columns: name, phone, khaataBalance, creditLimit, utilization%, lastPayment, status
- `GET /holders/[id]` — khata holder detail: balance, creditLimit, ledger (last 50 entries), bills (last 12), khaataStatus
- `PATCH /holders/[id]/credit-limit` — update creditLimit (body: creditLimit)
- `POST /holders/[id]/suspend` — suspend khata (body: reason)
- `POST /holders/[id]/reactivate` — reactivate suspended khata

---

## STEP 4 — Dashboard: Khata Holders Sub-tab

Add to `src/components/dashboard/tabs/kirana-tab.tsx`:
- "Khata Holders" section: fetch from `GET /api/v1/kirana/khata/holders`
- Table: Name, Phone, Balance (red if > 0), Credit Limit, Utilization %, Status badge (active=green, suspended=amber, overdue=red)
- Click row → detail drawer: ledger tab (reuse existing) + bills tab + credit limit edit + suspend/reactivate buttons

---

## STEP 5 — Tests

Create `tests/khata-phase-1b.test.ts`:
- initiateCheckout with paymentMethod="khata" creates a MarketplaceOrder
- initiateCheckout with paymentMethod="khata" writes a CustomerLedgerEntry (type="sale")
- initiateCheckout throws if credit limit exceeded
- processKhataPayment places order on credit
- processKhataPayment rejects if khaataStatus is not "active"
- processKhataPayment rejects if credit limit exceeded
- askForPaymentMethod includes "Khata" button for active khata customers
- askForPaymentMethod does NOT include "Khata" for non-khata customers
- API routes exist (holders, holder detail, credit-limit, suspend, reactivate)
- Dashboard component references khata holders

Total: ~15 scenarios, ~45 assertions.

---

## CRITICAL — Do Not
1. Do NOT allow khata orders if `khaataStatus !== "active"`. Suspended/overdue customers must pay via UPI/COD.
2. Do NOT skip the credit limit check. Always verify `khaataBalance + orderTotal <= creditLimit`.
3. Do NOT write CustomerLedgerEntry with `referenceType="OrderEvent"` for online orders — use `referenceType="MarketplaceOrder"`.
4. Do NOT set `paymentStatus` to "captured" for khata orders — use "khata_pending" (the customer hasn't paid yet).
5. Do NOT offer "Khata" as a payment method for non-retail tenants.

---

## NEXT PHASE HANDOFF

Phase 2 (Monthly Billing + Reminders) depends on:
- KhataBill model (Phase 1A)
- Customer.khaataBalance + khaataStatus (Phase 1A/1B)
- CustomerLedgerEntry for online khata orders (Phase 1B)

Phase 2 will:
1. Build khata-billing-service.ts (generateMonthlyBill, sendMonthlyKhataBills)
2. Build khata-reminder-service.ts (7d/15d/30d reminders)
3. Add cron jobs (monthly billing, daily reminders)
4. Add API routes for bills
5. Add Bills sub-tab to the dashboard

---

**END OF PHASE 1B PROMPT**
