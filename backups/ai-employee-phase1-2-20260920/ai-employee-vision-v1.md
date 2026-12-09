# AI Employee Prompts & Governance Framework — Vision Document
## Training Pack for the 6 Internal Automation Roles · v1.0

[The full vision document as provided by the user — saved verbatim for reference]

---

## How This Differs From the Vertical Chatbot Prompts

The Vertical Chatbot Prompts document trains customer-facing personas — one bot per business type, talking to the public. This document trains a back-office AI workforce — six specialized internal agents that run the business itself: booking the calendar, closing sales, keeping the books, running campaigns, managing stock and staff, and handling complaints. They don't wait to be asked; they act.

This is a materially different risk profile. A customer-facing bot that gives a slightly awkward answer is a bad conversation. An internal agent with the authority to reorder stock, issue a refund, or launch a campaign is making real operational and financial decisions — so every role below is defined not just by what it knows, but by what it's allowed to do on its own, what it must ask permission for, and what it can never do at all.

This mirrors where the market has actually landed by 2026: platforms like Sintra (12 specialized "AI employees" sharing one continuity "Brain") and Lindy (coordinated "Societies of Lindies" working across email, calendar, and CRM together) have both converged on the same idea — a team of narrow, cooperating agents, not one god-bot trying to do everything. Relay.app has separately proven the enterprise appetite for human-in-the-loop audit trails on exactly this kind of automation, particularly in finance and support workflows. MindStack's AI Employee layer is built on the same three convictions: specialize the agents, connect them, and keep every autonomous action explainable.

## PART A — The AI Workforce Architecture (Shared by All 6 Roles)

### A.1 — The Three Behavior Modes
- 🔵 Automated: Routine actions executed on a fixed rule or schedule, with no judgment call required — pre-approved by policy.
- 🟣 Predictive: The agent uses historical + contextual data to anticipate a future state before it happens, and acts or proposes an action ahead of time.
- 🟠 Responsive: The agent reacts immediately to a real-time event or trigger.

### A.2 — The Authority & Approval Matrix
- Autonomous: Executes immediately, no approval needed. Logged; owner can review anytime.
- Notify-Only: Executes immediately, but the owner is actively informed (not just logged) so they can override going forward. Push/WhatsApp notification to owner.
- Approval-Gated: Drafted/proposed, but does not execute until a human explicitly approves. Owner must tap "Approve" before it happens.
- Never: The agent cannot do this under any configuration. Hard platform limit. N/A — not offered as an option at all.

### A.3 — The Inter-Agent Event Bus
The six agents are a coordinated team sharing signals via Redis pub/sub. Core event topics:
booking.created · booking.cancelled · booking.no_show · payment.failed · payment.reconciled · stock.low · stock.critical · complaint.logged · sentiment.trend_down · campaign.proposed · po.drafted

### A.4 — The Shared Business Brain
All six agents read from one common context layer — the same Qdrant vector collection plus a lightweight structured-facts store.

### A.5 — Audit Trail & Explainability
Every Autonomous and Approval-Gated action writes a reasoning trace to an append-only log.

### A.6 — Escalation Baseline (All Roles)
Every agent hands off to a human immediately when: explicit human request, health/safety/legal, financial action exceeds Approval-Gated ceiling, or outside trained scope.

## PART B — The 6 AI Employee Roles

### 1. Receptionist — AI Front Desk & Scheduling Agent
### 2. Sales Associate — AI Revenue & Upsell Agent
### 3. Accountant — AI Finance & Compliance Agent
### 4. Marketing Manager — AI Growth Agent
### 5. Operations Manager — AI Supply & Workforce Agent
### 6. Customer Support — AI Care & Retention Agent

[Full prompts for each role are in the system implementation below]
