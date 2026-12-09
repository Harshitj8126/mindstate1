# R1 Receptionist — Phase-Wise Implementation Prompts (Master README)

> **Source Plan:** `/home/z/my-project/backups/ADMIN-PANEL-20261012/AI-EMPLOYEE-R1-RECEPTIONIST-PLAN.md` (607 lines)
> **Source Research:** Competitive analysis of Intercom Fin, Zendesk AI, Ada, Tidio, Gupshup, Yellow.ai, Haptik + WhatsApp Business API patterns + AI agent architecture patterns + India-specific considerations (in `/home/z/my-project/worklog.md` under Task ID `AI-EMPLOYEE-R1-PLANNING-20261018`).
> **Purpose:** This directory contains 7 phase-wise implementation prompts that break the R1 Receptionist plan into executable, self-contained chunks. Each prompt can be pasted to the assistant with "go with Phase R1.X" and the assistant will implement that phase end-to-end.
> **Do NOT code from this README.** Pick a phase prompt, paste it, and let the assistant execute.
> **Companion:** This is the first of 7 AI Employees to be operationalized. Phases R1.1A → R1.6 establish the foundation pattern that R2 (Sales Associate), R3 (Accountant), R4 (Marketing Manager), R5 (Operations Manager), R6 (Customer Support), and R7 (Strategy Analyst) will reuse.

---

## Why 7 Phases?

The plan defines 6 phases (R1.1–R1.6). R1.1 is the largest (~6-7 weeks of work covering the Conversation Manager, ConversationState model, customer identification, intent detection, WhatsApp webhook rewiring, RAG context enhancement, product catalog RAG, confidence-based escalation, and owner response routing). To make each prompt self-contained + executable end-to-end, R1.1 is split into 2 sub-phases (1A, 1B). Phases R1.2–R1.6 remain as-is.

| Phase | Duration | Focus | LOC estimate | Tests |
|---|---|---|---|---|
| 1A | 2-3 weeks | Conversation Foundation — ConversationState + Conversation Manager + customer ID + intent detection + WhatsApp webhook wiring | ~1,500 | ~38 assertions |
| 1B | 2-3 weeks | RAG Enhancements + Escalation — context wiring + product catalog RAG + confidence-threshold escalation + owner response routing | ~1,200 | ~32 assertions |
| 2 | 3-4 weeks | Booking Flow — rule engine + slot list + confirmation + reminders + no-show scoring + clinic/coaching variants + tool-handler bridge gap fix | ~2,000 | ~45 assertions |
| 3 | 4-5 weeks | Order Flow — NL item extraction + catalog match + cart + totals + UPI link + COD OTP via WhatsApp + status lookup | ~2,500 | ~52 assertions |
| 4 | 2-3 weeks | Waitlist + Proactive — waitlist rule + auto-fill on cancel + fix proactive ticks to send WhatsApp + list_upcoming_appointments tool + event bus wiring fix | ~1,500 | ~35 assertions |
| 5 | 2-3 weeks | Admin Dashboard + Metrics — R1 Receptionist tab + Pending Proposals panel + metrics service + RBAC + config persistence fix | ~1,800 | ~38 assertions |
| 6 | 2-3 weeks | Multilingual + Polish — Hinglish + per-vertical intent templates + CSAT + A/B + learning loop + 24h window + edge cases | ~1,200 | ~28 assertions |
| **Total** | **~18-24 weeks** | **End-to-end state-of-the-art R1 Receptionist** | **~11,700** | **~268 assertions** |

---

## Phase Interconnection Map

```
┌──────────────────────────────────────────────────────────────────────────┐
│  PHASE 1A — Conversation Foundation                                       │
│  • ConversationState + AiReminderLog + AiEscalationLog models            │
│  • Extend Conversation (+conversationStateId) + AiEmployeeRoleConfig      │
│    (+configJson, +commandTemplateOverride, +personaOverride)              │
│  • R1 Conversation Manager (src/lib/r1-receptionist/)                    │
│    - handleCustomerMessage (router)                                       │
│    - detectIntent (LLM-based intent classification)                       │
│    - resolveCustomer (phone → Customer, create if missing)               │
│  • Rewire WhatsApp webhook receiveMessage to route through R1 manager    │
│  • R1 persona injection (populate activeEmployeeRoles in industry-prompts)│
│  • Intent stubs return "coming soon" + escalate (real flows in 1B/2/3/4) │
└──────────────────────────────────┬────────────────────────────────────────┘
                                   │
                                   ▼
┌──────────────────────────────────────────────────────────────────────────┐
│  PHASE 1B — RAG Enhancements + Escalation                                 │
│  • Enhance ragQuery with conversationContext (last 5 msgs + customer)    │
│  • Product catalog RAG (index AssetListings, fuzzy match title/tags)      │
│  • RichResponse product_card block + "Add to Cart" button                │
│  • Confidence-threshold escalation (groundedness < 0.6 → escalation)      │
│  • Escalation service (create Ticket + AiEscalationLog + notify owner)   │
│  • Owner response routing (owner's WhatsApp reply → back to customer)    │
│  • "escalation" intent + owner phone detection in receiveMessage         │
└──────────────────────────────────┬────────────────────────────────────────┘
                                   │
                                   ▼
┌──────────────────────────────────────────────────────────────────────────┐
│  PHASE 2 — Booking Flow                                                   │
│  • Booking rule engine (state machine: initiate → slots → confirm)       │
│  • WhatsApp interactive list of available slots                           │
│  • Confirm via button reply → bookAppointment (salon-scheduling.ts)       │
│  • Clinic + Coaching admission variants                                   │
│  • Bridge coaching-erp admission + parent OTP handlers in tool-handlers  │
│  • Reminder scheduler (24h + 2h before, RichResponse with buttons)       │
│  • No-show risk scoring (existing scoreNoShowRisk) → extra reminder      │
│  • Reminder response handler (Confirm/Reschedule/Cancel)                  │
└──────────────────────────────────┬────────────────────────────────────────┘
                                   │
                                   ▼
┌──────────────────────────────────────────────────────────────────────────┐
│  PHASE 3 — Order Flow                                                     │
│  • Order rule engine (NL → items → catalog match → cart → totals → pay)   │
│  • AssetConsumer resolver (phone → AssetConsumer, create if missing)    │
│  • addItemToCart + computeCartTotals (existing cart-service)             │
│  • UPI deep link generation (existing kirana-upi.ts)                      │
│  • Razorpay checkout link for card/netbanking                            │
│  • COD OTP via WhatsApp (send OTP, customer replies, verify)             │
│  • Order status lookup intent                                            │
│  • Edit/Cancel cart flow                                                  │
└──────────────────────────────────┬────────────────────────────────────────┘
                                   │
                                   ▼
┌──────────────────────────────────────────────────────────────────────────┐
│  PHASE 4 — Waitlist + Proactive                                           │
│  • Waitlist rule engine (full → offer waitlist → notify on slot open)     │
│  • Auto-fill on cancellation (wire booking.cancelled → waitlist notify)  │
│  • Waitlist response handler (YES → confirmWaitlistEntry, NO → next)      │
│  • Fix proactive ticks to actually send WhatsApp (not just proposals)     │
│    - autonomyTier=0 (auto) → executeProposals directly                    │
│    - autonomyTier=1 (notify) → WhatsApp to owner with Approve/Reject       │
│  • Add salon.list_upcoming_appointments Copilot tool (gap fix)            │
│  • Proactive tick executor + owner approval flow                          │
└──────────────────────────────────┬────────────────────────────────────────┘
                                   │
                                   ▼
┌──────────────────────────────────────────────────────────────────────────┐
│  PHASE 5 — Admin Dashboard + Metrics                                      │
│  • R1 Receptionist merchant dashboard tab                                 │
│    - Today's Conversations sub-tab (intent + resolution status)           │
│    - Escalations sub-tab (open escalations + owner respond)               │
│    - Pending Proposals sub-tab (Approve/Reject)                            │
│    - Metrics sub-tab (auto-resolution, FRT, conversion, CSAT)             │
│    - Configuration sub-tab (persona, FAQs, language, autonomy)            │
│  • Pending AI Proposals panel on owner dashboard home                     │
│  • R1 metrics service (getAutoResolutionRate, getEscalationRate, etc.)    │
│  • Fix AiEmployeeRoleConfig persistence (commandTemplateOverride, etc.)  │
│  • RBAC section "r1_receptionist"                                          │
│  • 7 admin API endpoints                                                   │
└──────────────────────────────────┬────────────────────────────────────────┘
                                   │
                                   ▼
┌──────────────────────────────────────────────────────────────────────────┐
│  PHASE 6 — Multilingual + Polish                                          │
│  • Hinglish/Hindi language detection + Indic LLM routing                  │
│  • Per-vertical intent templates (10 verticals, JSON files)               │
│  • CSAT survey (1h after resolution, 1-5 via WhatsApp reply)              │
│  • A/B testing framework (deterministic hash → variant)                   │
│  • Learning loop integration (escalation → CopilotLearningPair)           │
│  • Edge cases (24h window, business closed, multi-message queue, race)    │
└──────────────────────────────────────────────────────────────────────────┘
```

---

## How to Use These Prompts

### Option 1 — Execute one phase at a time (recommended)
```
Paste: "Read /home/z/my-project/backups/ADMIN-PANEL-20261012/R1-PHASE-1A-PROMPT.md and execute every step end-to-end. Save the implementation report + append the worklog entry + commit to git when done."
```
Wait for completion, verify, then paste Phase 1B, then 2, etc.

### Option 2 — Execute Phase 1 as a batch (1A → 1B sequentially)
```
Paste: "Read the two phase prompts R1-PHASE-1A-PROMPT and R1-PHASE-1B-PROMPT from /home/z/my-project/backups/ADMIN-PANEL-20261012/ and execute both sequentially. Save report + worklog + commit to git after each sub-phase."
```

### Option 3 — Execute all phases (not recommended — too much for one session)
```
Paste: "Read all 7 phase prompts from /home/z/my-project/backups/ADMIN-PANEL-20261012/ and execute them in order (1A → 1B → 2 → 3 → 4 → 5 → 6). Save report + worklog + commit to git after each phase."
```

---

## Files in This Directory

| File | Lines | Purpose |
|---|---|---|
| `R1-RECEPTIONIST-PHASES-MASTER-README.md` | This file | Overview + phase interconnection map + usage instructions |
| `R1-PHASE-1A-PROMPT.md` | ~650 | Conversation Foundation (ConversationState + Conversation Manager + customer ID + intent detection + WhatsApp webhook wiring) |
| `R1-PHASE-1B-PROMPT.md` | ~600 | RAG Enhancements + Escalation (context wiring + product catalog RAG + confidence-threshold escalation + owner response routing) |
| `R1-PHASE-2-PROMPT.md` | ~700 | Booking Flow (rule engine + slot list + confirmation + reminders + no-show scoring + clinic/coaching + tool-handler bridge) |
| `R1-PHASE-3-PROMPT.md` | ~750 | Order Flow (NL extraction + catalog match + cart + totals + UPI link + COD OTP via WhatsApp + status lookup) |
| `R1-PHASE-4-PROMPT.md` | ~650 | Waitlist + Proactive (waitlist rule + auto-fill + fix proactive ticks + list_upcoming tool + event bus wiring) |
| `R1-PHASE-5-PROMPT.md` | ~700 | Admin Dashboard + Metrics (R1 Receptionist tab + Pending Proposals + metrics service + RBAC + config fix) |
| `R1-PHASE-6-PROMPT.md` | ~600 | Multilingual + Polish (Hinglish + per-vertical templates + CSAT + A/B + learning loop + edge cases) |

---

## What Each Phase Prompt Contains

Every phase prompt follows this structure:
1. **Mission** — what this phase delivers
2. **Context** — files to read first (plan sections, existing codebase)
3. **Prerequisites** — what must be done before starting (prior phases, env vars, packages)
4. **Step-by-step tasks** — with exact file paths, function signatures, API route paths, Prisma schema additions
5. **Tests** — exact test files + assertion counts
6. **Acceptance criteria** — what to verify after implementation
7. **Critical — Do Not** — rules to prevent breaking existing functionality
8. **Next phase handoff** — what the next phase depends on

---

## Global Rules (Apply to All Phases)

1. **Always read the R1 Plan + the audit report before starting.** Each phase prompt references specific sections — read them. The audit report is in `worklog.md` under Task ID `AI-EMPLOYEE-R1-PLANNING-20261018` and the Explore sub-agent's audit. Run `grep -A 200 "Task ID: AI-EMPLOYEE-R1-PLANNING" /home/z/my-project/worklog.md` to find it.
2. **Always read the previous phase's worklog entry.** Use `grep -A 100 "Task ID: R1-PHASE-X" /home/z/my-project/worklog.md` to see what was done.
3. **Never break existing tests.** Run `bun tests/ai-employee-*.test.ts` + `bun tests/copilot-*.test.ts` after each phase — they must still pass.
4. **Never use `bun run build`.** Use `bun run dev` for dev server, `bun run lint` for linting, `bun tests/<file>.test.ts` for tests.
5. **Always run `bun run db:push` after schema changes.** Don't forget — Prisma client must be regenerated.
6. **Always run `bun run lint` before reporting completion.** 0 errors required.
7. **Always verify via Agent Browser.** Open the merchant dashboard, send a test WhatsApp message via the dev webhook, confirm R1 responds correctly.
8. **Always save the implementation report + append worklog + commit to git.** Use the standard template.
9. **Never store plaintext API keys.** Use existing `integrations/credential-vault.ts` for encryption.
10. **Never confuse the two tool systems.** R1 uses `src/lib/copilot/tool-handlers.ts` (NOT `src/lib/tool-registry.ts` or `src/lib/salon-ai-tools.ts` — those are the customer-facing chatbot's legacy system).
11. **Always preserve the WhatsApp Business API 24-hour rule.** Session messages must be within 24h of the last customer message; otherwise use a template message. Phase 6 handles this explicitly.
12. **Always test on Sharma Kirana (the user's test tenant).** After each phase, send a real WhatsApp message via the dev webhook to confirm R1 responds correctly.

---

## Phase Summary Table

| Phase | New Models | Extended Models | New APIs | New UI Pages | New Tools | Tests |
|---|---|---|---|---|---|---|
| 1A | 3 (ConversationState, AiReminderLog, AiEscalationLog) | 2 (Conversation +1, AiEmployeeRoleConfig +3) | 0 (internal wiring only) | 0 | 0 | ~38 |
| 1B | 1 (CsatSurvey — schema-only, used in Phase 6) | 1 (ragQuery params) | 0 (internal wiring only) | 0 | 0 | ~32 |
| 2 | 0 | 0 | 0 (internal) | 0 | 2 (salon.list_upcoming_appointments, coaching admission handler bridge) | ~45 |
| 3 | 0 | 0 | 0 (internal) | 0 | 0 (reuses existing ASSET services) | ~52 |
| 4 | 0 | 1 (ScheduledJob — for reminders) | 0 (internal) | 0 | 1 (salon.list_upcoming_appointments — moved here from Phase 2 if not done there) | ~35 |
| 5 | 1 (R1DailyMetrics — materialized view) | 1 (AiEmployeeRoleConfig — fix persistence) | 7 | 1 (R1 Receptionist dashboard tab with 5 sub-tabs) | 0 | ~38 |
| 6 | 1 (CsatSurvey — service) | 0 | 2 (CSAT submit + A/B variant) | 0 | 0 | ~28 |
| **Total** | **5** | **5** | **9** | **1** | **3** | **~268** |

*Note: The CsatSurvey Prisma model is created in Phase 1B (schema-only) to avoid a schema migration in Phase 6. The actual CSAT survey service is built in Phase 6.*

---

## Acceptance Checklist (End-to-End, After All Phases)

- [ ] Customer messages "hi" on WhatsApp → R1 greets with business name + capabilities menu
- [ ] Customer asks "What are your hours?" → R1 answers from knowledge base with confidence > 0.6
- [ ] Customer asks a question not in KB → R1 says "let me check with the owner" + creates ticket + owner gets WhatsApp notification
- [ ] Owner replies on WhatsApp → R1 forwards the answer back to the customer
- [ ] Customer says "book haircut tomorrow 3pm" → R1 shows available slots as WhatsApp list → customer picks → R1 confirms → appointment created → 24h + 2h reminders scheduled
- [ ] No-show risk > 0.6 → additional reminder sent 24h before
- [ ] Customer cancels via reminder reply "X" → next waitlist person gets "slot opened" notification within 1 minute
- [ ] Customer says "I want 2kg jeera rice" → R1 finds product → builds cart → shows total → customer confirms → UPI link sent → payment captured → order placed → tracking link sent
- [ ] Customer says "where is my order?" → R1 looks up last order → "Order #ORD-2026-0042 is out for delivery, ETA 30-45 min"
- [ ] Customer says "any slots for tomorrow?" → fully booked → R1 offers waitlist → customer joins → position #3 → slot opens → "15 min to claim"
- [ ] Customer speaks Hinglish → R1 responds in Hinglish
- [ ] Customer messages after 24h window → R1 sends template message "Sorry we missed you"
- [ ] Business is closed → R1 says "We're currently closed, hours are X. I can still answer questions."
- [ ] Owner opens dashboard → "AI Receptionist" tab shows today's conversations, escalations, pending proposals, metrics
- [ ] Owner sees pending proactive proposal → Approves via WhatsApp button → R1 executes (sends reminder/campaign)
- [ ] 1 hour after resolution → CSAT survey sent → customer replies "4" → stored
- [ ] All 22 existing AI Employee tests still pass (no regression)
- [ ] All ~268 new assertions pass
- [ ] Lint: 0 errors

When all phases are complete, R1 Receptionist is state-of-the-art — matching Intercom Fin's 50-75% auto-resolution benchmark, with WhatsApp-native order/booking acceptance, per-vertical intelligence, no-show prediction, Indic language support, UPI payment links, conversation memory, structured escalation, and a learning loop. This establishes the foundation pattern for R2–R7.

---

## R1 vs. the Other 6 AI Employees

R1 is the **front door** — every customer interaction starts with R1. The other 6 employees (R2 Sales Associate, R3 Accountant, R4 Marketing Manager, R5 Operations Manager, R6 Customer Support, R7 Strategy Analyst) are mostly **proactive** — they run scheduled ticks, generate proposals, and surface insights to the owner. R1 is the only one that's **reactive** — it responds to customer messages in real time.

| Aspect | R1 Receptionist | R2–R7 |
|---|---|---|
| Trigger | Customer WhatsApp message | Scheduled cron + events |
| Mode | Reactive (real-time) | Proactive (scheduled) |
| Output | Direct WhatsApp reply to customer | AiActionProposal → owner approval → execution |
| Conversation state | Yes (ConversationState model) | No (one-shot ticks) |
| Tools | RAG + rules + Copilot | Copilot only |
| Autonomy | Per-action (auto/notify/approve) | Per-action (auto/notify/approve) |
| Metrics | Auto-resolution, FRT, CSAT | ROI, savings, cost |

The R1 Conversation Manager (built in Phase 1A) becomes the **template** for R6 Customer Support — when R6 is operationalized, it will reuse the Conversation Manager with a different persona + different tools. The escalation flow (built in Phase 1B) becomes the **template** for all 7 employees — when any AI Employee can't handle something, it routes through the same escalation service.

---

## What Makes R1 "State of the Art" (After All 7 Phases)

1. **WhatsApp-native** — built for India's #1 messaging platform, not a web chat widget
2. **Hybrid AI + Rules** — Ada's pattern: deterministic rules for booking/order/waitlist, LLM for FAQ/recommendations
3. **Order acceptance via chat** — no competitor accepts orders via WhatsApp natural language (Intercom Fin, Zendesk, Ada, Tidio all require web checkout)
4. **Per-vertical intelligence** — pre-built intents, KB templates, and flows for 10 Indian verticals
5. **No-show prediction** — ML-based proactive reminders (salon/clinic specific)
6. **Indic language support** — Hinglish, Tamil-English code-mixing via Sarvam/Bhashini (Phase 6)
7. **UPI payment links** — seamless payment without leaving WhatsApp
8. **Conversation memory** — short-term (cart state, booking in progress) + long-term (customer preferences, order history)
9. **Structured escalation** — not just "please contact us" but ticket creation + owner notification + response routing
10. **Learning loop** — learns from every interaction (existing infrastructure) to improve over time

---

**END OF MASTER README**
