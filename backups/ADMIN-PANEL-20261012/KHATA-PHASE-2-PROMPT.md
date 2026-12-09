# Khata System — Phase 2 Implementation Prompt
## Monthly Billing + Payment Reminders + Dashboard Bills

> **Source PRD:** `/home/z/my-project/backups/ADMIN-PANEL-20261012/KHATA-SYSTEM-PRD.md` — read sections 3.3, 3.4, 5.3, 5.4 before starting.
> **Previous phase:** Phase 1B built online khata payment (checkout + R1 integration + holder management).
> **Estimated effort:** 2-3 weeks, ~800 LOC, ~35 test assertions.
> **Goal:** Build the monthly billing cycle (generate KhataBill on the 1st of every month + send WhatsApp bill with UPI link) + payment reminders (7d/15d/30d after bill) + Bills sub-tab on the dashboard.

---

## MISSION

Phase 1B let customers order on khata. But nobody reminds them to pay. In the traditional khata system, the shopkeeper tallies the account at month-end and tells the customer "your total is ₹X." We need to automate this:
1. On the 1st of every month, generate a KhataBill for each customer with khaataBalance > 0
2. Send a WhatsApp bill with the summary + a UPI payment link
3. 7 days later: friendly reminder
4. 15 days later: urgent reminder
5. 30 days later: warning + potential suspension

---

## STEP 1 — Khata Billing Service

Create `src/lib/kirana/khata-billing-service.ts`:

Functions:
- `generateMonthlyBill({ tenantId, customerId, billingPeriod })` — queries CustomerLedgerEntry for the billing period (1st to last day of the month), computes opening balance / total purchases / total payments / closing balance, creates a KhataBill row with billNumber "KHATA-YYYY-MM-NNNN"
- `sendMonthlyKhataBills({ tenantId })` — for each customer with khaataBalance > 0: call generateMonthlyBill + send WhatsApp bill via sendMessage with UPI link
- `getBillDetail({ tenantId, billId })` — returns the KhataBill + the CustomerLedgerEntry rows for the billing period (itemized)
- `listBills({ tenantId, filters })` — paginated list of KhataBill rows (filter by billingPeriod, status, customerId)

The WhatsApp bill message:
```
📊 Your {businessName} khata bill for {Month} {Year}:

Opening balance: ₹{openingBalance}
Purchases this month: ₹{totalPurchases}
Payments this month: ₹{totalPayments}
─────────────────────
Current outstanding: ₹{closingBalance}
Credit limit: ₹{creditLimit}
Available credit: ₹{availableCredit}

Pay now: {UPI Link for closingBalance}
Or pay partial: Reply with the amount (e.g. '5000')

Thank you for shopping with us! 🙏
```

---

## STEP 2 — Khata Reminder Service

Create `src/lib/kirana/khata-reminder-service.ts`:

Functions:
- `sendKhataPaymentReminders({ tenantId })` — runs daily. For each customer with khaataBalance > 0, check the most recent KhataBill's sentAt:
  - 7 days after: friendly reminder ("🔔 Friendly reminder: your khata balance is ₹X. Pay now: [UPI Link]")
  - 15 days after: urgent reminder ("⚠️ Your khata balance is ₹X (15 days overdue). Pay now: [UPI Link]")
  - 30 days after: warning ("🔴 Your khata balance of ₹X is 30 days overdue. Your khata may be suspended. Pay now: [UPI Link]. Reply 'talk to owner' to discuss.")
  - 30+ days: optionally auto-suspend (if `tenant.khaataAutoSuspend` is true — configurable)
- Each reminder writes an AiReminderLog row (type="khata_payment_reminder")
- Each reminder includes a UPI deep link (generateUPILink from kirana-upi.ts)

---

## STEP 3 — Cron Jobs

Add to the existing scheduler (or create new cron endpoints):
- `POST /api/v1/cron/khata-monthly-billing` — runs on the 1st of every month at 9 AM IST. Calls `sendMonthlyKhataBills` for all tenants with khaataEnabled=true.
- `POST /api/v1/cron/khata-daily-reminders` — runs daily at 10 AM IST. Calls `sendKhataPaymentReminders` for all tenants with khaataEnabled=true.

---

## STEP 4 — API Routes

Create under `src/app/api/v1/kirana/khata/`:
- `GET /bills` — list bills (filters: billingPeriod, status, customerId). Paginated.
- `GET /bills/[id]` — bill detail (KhataBill + CustomerLedgerEntry rows for the period)

---

## STEP 5 — Dashboard: Bills Sub-tab

Add to `src/components/dashboard/tabs/kirana-tab.tsx`:
- "Bills" section: fetch from `GET /api/v1/kirana/khata/bills`
- Table: Customer, Period (YYYY-MM), Opening, Purchases, Payments, Closing, Status (sent/paid/partial/overdue)
- Click row → detail: show the bill summary + the ledger entries for that period (itemized purchases + payments)
- "Send Bill Now" button (for manual re-send) — calls `sendMonthlyKhataBills` for a specific customer

---

## STEP 6 — Tests

Create `tests/khata-phase-2.test.ts`:
- generateMonthlyBill creates a KhataBill with correct amounts
- generateMonthlyBill computes opening/closing balance from ledger entries
- generateMonthlyBill billNumber format "KHATA-YYYY-MM-NNNN"
- sendMonthlyKhataBills sends WhatsApp to all customers with balance > 0
- sendKhataPaymentReminders sends 7-day reminder
- sendKhataPaymentReminders sends 15-day reminder
- sendKhataPaymentReminders sends 30-day warning
- sendKhataPaymentReminders does NOT send to customers with balance = 0
- KhataBill model accessible via Prisma
- API routes exist (bills list, bill detail)
- Cron endpoint files exist

Total: ~12 scenarios, ~35 assertions.

---

## CRITICAL — Do Not
1. Do NOT send bills more than once per month per customer. Check if a KhataBill already exists for the billing period.
2. Do NOT send reminders to customers with khaataBalance = 0.
3. Do NOT auto-suspend without the 30-day warning first.
4. Do NOT include other customers' balances in the WhatsApp bill (privacy).
5. Do NOT forget the UPI link — every bill + reminder must include a payment link.

---

## NEXT PHASE HANDOFF

Phase 3 (Analytics + Polish) depends on:
- KhataBill rows (Phase 2)
- CustomerLedgerEntry for online khata orders (Phase 1B)
- Customer.khaataBalance + khaataStatus (Phase 1A)

Phase 3 will:
1. Build khata-analytics-service.ts (outstanding, collection rate, aging, top holders)
2. Add Overview + Analytics sub-tabs to the dashboard
3. Add "khaata" segment to segmentation-engine.ts
4. Add R1 settlement flow ("I want to pay my khata" → UPI link → settlement)

---

**END OF PHASE 2 PROMPT**
