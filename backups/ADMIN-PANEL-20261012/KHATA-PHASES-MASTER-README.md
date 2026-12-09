# Khata System — Phase-Wise Implementation Prompts (Master README)

> **Source PRD:** `/home/z/my-project/backups/ADMIN-PANEL-20261012/KHATA-SYSTEM-PRD.md`
> **Scope:** Khata (credit account) system for kirana/grocery businesses on the ASSET marketplace + R1 WhatsApp ordering + dashboard.
> **Vertical restriction:** `businessType === "retail"` only. Other verticals do NOT get khata.
> **Estimated effort:** 4 phases, ~3,500 LOC, ~150 test assertions, ~8-10 weeks total.

---

## Why 4 Phases?

The PRD defines 4 implementation areas: (1) data models + khata request/approval, (2) online khata payment + R1 integration, (3) monthly billing + payment reminders, (4) analytics + dashboard polish. Each phase is self-contained + executable end-to-end.

| Phase | Duration | Focus | LOC | Tests |
|---|---|---|---|---|
| 1A | 2-3 weeks | Data Models + Khata Request/Approval + Dashboard pending requests | ~1,000 | ~40 |
| 1B | 2-3 weeks | Online Khata Payment (Checkout + R1) + Dashboard holders | ~1,200 | ~45 |
| 2 | 2-3 weeks | Monthly Billing + Payment Reminders + Dashboard bills | ~800 | ~35 |
| 3 | 1-2 weeks | Analytics + Dashboard analytics + Segment + R1 settlement | ~500 | ~30 |
| **Total** | **~8-10 weeks** | **End-to-end khata system** | **~3,500** | **~150** |

---

## Phase Interconnection Map

```
PHASE 1A — Foundation
  • KhataRequest + KhataBill models
  • Customer.khaataStatus + Tenant.khaataEnabled
  • MarketplaceOrder paymentMethod="khata" (schema)
  • khata-request-service.ts (request, approve, reject)
  • API: POST request, GET requests, POST approve/reject
  • Dashboard: Pending Requests sub-tab
         │
         ▼
PHASE 1B — Online Khata Payment
  • checkout-service.ts: "khata" branch in initiateCheckout
  • order-rule.ts: processKhataPayment + "Khata" button in askForPaymentMethod
  • Credit limit check before order
  • CustomerLedgerEntry for online orders (referenceType="MarketplaceOrder")
  • API: GET holders, GET holder detail, PATCH credit-limit, POST suspend/reactivate
  • Dashboard: Khata Holders sub-tab
         │
         ▼
PHASE 2 — Monthly Billing + Reminders
  • khata-billing-service.ts (generateMonthlyBill, sendMonthlyKhataBills)
  • khata-reminder-service.ts (7d/15d/30d reminders)
  • Cron: monthly (1st, 9 AM IST), daily (10 AM IST)
  • KhataBill generation + WhatsApp sending + UPI link
  • API: GET bills, GET bill detail
  • Dashboard: Bills sub-tab
         │
         ▼
PHASE 3 — Analytics + Polish
  • khata-analytics-service.ts (outstanding, collection rate, aging, top holders)
  • Dashboard: Overview sub-tab + Analytics sub-tab (charts)
  • "khaata" segment in segmentation-engine.ts
  • R1: "I want to pay my khata" → settlement via WhatsApp
  • API: GET analytics
```

---

## How to Use These Prompts

### Execute one phase at a time (recommended)
```
Paste: "Read /home/z/my-project/backups/ADMIN-PANEL-20261012/KHATA-PHASE-1A-PROMPT.md and execute every step end-to-end. Save the implementation report + append the worklog entry + commit to git when done."
```

---

## Files in This Directory

| File | Purpose |
|---|---|
| `KHATA-SYSTEM-PRD.md` | The comprehensive PRD (domain research, features, data model, API routes, phases) |
| `KHATA-PHASES-MASTER-README.md` | This file — overview + phase map + usage |
| `KHATA-PHASE-1A-PROMPT.md` | Data Models + Khata Request/Approval + Dashboard pending requests |
| `KHATA-PHASE-1B-PROMPT.md` | Online Khata Payment (Checkout + R1) + Dashboard holders |
| `KHATA-PHASE-2-PROMPT.md` | Monthly Billing + Payment Reminders + Dashboard bills |
| `KHATA-PHASE-3-PROMPT.md` | Analytics + Dashboard analytics + Segment + R1 settlement |

---

## Global Rules (Apply to All Phases)

1. **Always read the PRD before starting.** Each phase references specific sections.
2. **Always read the previous phase's worklog entry.**
3. **Never break existing tests.** Run all existing R1 + kirana tests after each phase.
4. **Never use `bun run build`.** Use `bun run dev` + `bun run lint` + `bun tests/<file>.test.ts`.
5. **Always run `bun run db:push` after schema changes.**
6. **Always run `bun run lint` before reporting completion.**
7. **Always verify via Agent Browser.** Open the kirana dashboard + verify the khata tab renders.
8. **Never allow khata for non-retail verticals.** Gate on `businessType === "retail"`.
9. **Never charge interest on khata.** This is a cultural norm — khata is a convenience, not a loan.
10. **Never expose another customer's khata balance.** Privacy guardrail.

---

**END OF MASTER README**
