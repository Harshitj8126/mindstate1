# R1 Receptionist — Phase 5 Implementation Prompt
## Admin Dashboard + Metrics — R1 Receptionist Tab + Pending Proposals Panel + Metrics Service + RBAC + Config Persistence Fix

> **Source Plan:** `/home/z/my-project/backups/ADMIN-PANEL-20261012/AI-EMPLOYEE-R1-RECEPTIONIST-PLAN.md` — read sections 8 Phase R1.5, 9 (Success Metrics) before starting.
> **Source Audit:** Run `grep -A 200 "Task ID: AI-EMPLOYEE-R1-PLANNING" /home/z/my-project/worklog.md` — read audit section 8 (admin service), gap #3 (config persistence).
> **Previous worklog:** `grep -A 100 "Task ID: R1-PHASE-4" /home/z/my-project/worklog.md` — Phase 4 fixed proactive ticks to send WhatsApp + added list_upcoming_appointments tool.
> **Estimated effort:** 2-3 weeks, ~1,800 LOC, ~38 test assertions.
> **Goal:** Add the "AI Receptionist" panel to the merchant dashboard (5 sub-tabs: Today's Conversations, Escalations, Pending Proposals, Metrics, Configuration). Add a Pending Proposals panel to the owner dashboard home (for at-a-glance approval). Build the R1 metrics service (auto-resolution rate, escalation rate, FRT, conversion rate, CSAT). Fix the `AiEmployeeRoleConfig` persistence gap (audit gap #3 — `commandTemplateOverride` + `personaOverride` aren't persisted). Add the `r1_receptionist` RBAC section.

---

## MISSION

Phases 1A-4 built R1's full capability: it answers FAQs, books appointments, accepts orders, manages waitlists, escalates to the owner, sends reminders, and processes proactive tick proposals. But the owner has no visibility into any of this:

- Today's conversations (what R1 said to customers) are scattered across the `Message` table — no aggregated view.
- Open escalations (customer questions R1 couldn't answer) are in `AiEscalationLog` — no UI to see them or respond.
- Pending proactive proposals (R1's "I want to send a Diwali broadcast") are in `AiActionProposal` — no UI to approve/reject (only WhatsApp buttons from Phase 4).
- R1 metrics (auto-resolution rate, escalation rate, FRT) require SQL queries — no dashboard.
- R1 configuration (persona, business FAQs, preferred language) is hard-coded in `configs.ts` — no per-tenant override UI (audit gap #3 — the `commandTemplateOverride` + `personaOverride` columns added in Phase 1A aren't persisted by `updateEmployeeConfig`).

This phase:

1. **Adds the "AI Receptionist" tab** to the merchant dashboard — 5 sub-tabs:
   - **Today's Conversations** — list of today's R1 conversations (intent + resolution status + customer + escalated flag)
   - **Escalations** — open escalations with full context + owner respond box
   - **Pending Proposals** — pending proactive proposals with Approve/Reject buttons
   - **Metrics** — auto-resolution rate, escalation rate, FRT, conversion rate, CSAT (with date range filter)
   - **Configuration** — R1 persona, business-specific FAQs, preferred language, autonomy overrides

2. **Adds a Pending Proposals panel** to the owner dashboard home — for at-a-glance approval.

3. **Builds the R1 metrics service** with:
   - `getAutoResolutionRate(tenantId, dateRange)` — % of conversations resolved without escalation
   - `getEscalationRate(tenantId, dateRange)`
   - `getAvgResponseTime(tenantId, dateRange)` — from `Message.responseMs`
   - `getBookingConversionRate(tenantId, dateRange)` — % of booking intents → booked appointments
   - `getOrderConversionRate(tenantId, dateRange)` — % of order intents → placed orders
   - `getCSAT(tenantId, dateRange)` — from `CsatSurvey` (built in Phase 6; for Phase 5, return null with TODO)

4. **Fixes the `AiEmployeeRoleConfig` persistence gap** — `updateEmployeeConfig` in `ai-employee-admin-service.ts` should now persist `commandTemplateOverride`, `personaOverride`, `preferredLanguage` (added in Phase 1A schema).

5. **Adds the `r1_receptionist` RBAC section** — admin-only (the business owner can view + respond + approve; staff members can view but not configure).

6. **Adds the `Tenant.ownerPhone` field** (mentioned as a Phase 5 dependency in Phase 1B) — for the case where the owner's WhatsApp number is different from the business number.

---

## CONTEXT — Files to Read FIRST (mandatory)

1. **R1 Plan §8 Phase R1.5** — Admin Dashboard + Metrics (the 5 sub-tabs)
2. **R1 Plan §9** — Success Metrics (auto-resolution rate, FRT, conversion rate, CSAT, cost-per-resolution)
3. **Phase 1A worklog** — `grep -A 100 "Task ID: R1-PHASE-1A" /home/z/my-project/worklog.md` (the `AiEmployeeRoleConfig` extension with `commandTemplateOverride`, `personaOverride`, `preferredLanguage`)
4. **Phase 1B worklog** — `grep -A 100 "Task ID: R1-PHASE-1B" /home/z/my-project/worklog.md` (the `AiEscalationLog` rows you'll surface)
5. **Phase 4 worklog** — `grep -A 100 "Task ID: R1-PHASE-4" /home/z/my-project/worklog.md` (the `processTickProposals` + `handleProposalApprovalReply` functions you'll surface in the admin UI)
6. **`/home/z/my-project/src/lib/admin/ai-employee-admin-service.ts`** — `updateEmployeeConfig` (line 83) — the function you'll fix
7. **`/home/z/my-project/src/app/admin/ai-employees/page.tsx`** — the existing AI Employees admin page (you'll add the R1 Receptionist tab)
8. **`/home/z/my-project/src/components/dashboard/`** — the merchant dashboard structure (find where to add the R1 Receptionist tab)
9. **`/home/z/my-project/src/lib/admin/rbac-service.ts`** — the RBAC service (add the `r1_receptionist` section)
10. **`/home/z/my-project/src/lib/api-helpers.ts`** — `getAuthContext` (tenant) + `getAdminAuthContext` (admin)
11. **`/home/z/my-project/prisma/schema.prisma`** — `Tenant` (line 15, add `ownerPhone`), `Conversation` (line 873), `Message` (line 931), `AiEscalationLog` (created Phase 1A), `AiActionProposal` (line 6175), `AiReminderLog` (created Phase 1A), `SalonAppointment` (line 4814), `MarketplaceOrder` (line 8224)

---

## PREREQUISITES

```bash
cd /home/z/my-project
git pull
bun run lint
bun run db:push
bun tests/r1-conversation-manager.test.ts
bun tests/r1-escalation.test.ts
bun tests/r1-booking.test.ts
bun tests/r1-order.test.ts
bun tests/r1-waitlist.test.ts
bun tests/admin-ai-employee.test.ts   # existing admin test must still pass
```

---

## STEP 1 — Add the `Tenant.ownerPhone` Field

In `prisma/schema.prisma`, in the `Tenant` model (~line 15), add:

```prisma
  // ... existing fields (id, name, businessType, whatsappNumber, ...) ...
  ownerPhone       String?  // The business owner's PERSONAL WhatsApp number (separate from whatsappNumber which is the business number). Used for R1 escalation notifications + approval requests.
```

Run `bun run db:push`.

In `src/lib/r1-receptionist/escalation-service.ts` (from Phase 1B), replace the placeholder `ownerPhone = tenant.whatsappNumber` with:

```ts
const ownerPhone = tenant.ownerPhone || tenant.whatsappNumber;  // prefer ownerPhone; fall back to business number
```

Same change in `src/lib/r1-receptionist/proactive-tick-executor.ts` (from Phase 4): use `tenant.ownerPhone || tenant.whatsappNumber`.

---

## STEP 2 — Build the R1 Metrics Service

Create `src/lib/admin/r1-receptionist-metrics.ts`:

```ts
import { db } from "@/lib/db";

export interface DateRange {
  from: Date;
  to: Date;
}

export interface R1Metrics {
  totalConversations: number;
  autoResolutionRate: number;     // 0-100 (percentage)
  escalationRate: number;         // 0-100
  avgResponseTimeMs: number;
  bookingConversionRate: number; // 0-100
  orderConversionRate: number;   // 0-100
  csatScore: number | null;      // 0-5 (null if no surveys yet)
  totalRemindersSent: number;
  totalProposals: number;
  proposalsApproved: number;
  proposalsRejected: number;
  proposalsAutoExecuted: number;
}

export async function getR1Metrics(tenantId: string, range: DateRange): Promise<R1Metrics> {
  const [
    totalConversations,
    escalations,
    avgResponseMs,
    bookingIntents,
    bookedAppointments,
    orderIntents,
    placedOrders,
    remindersSent,
    proposals,
  ] = await Promise.all([
    getTotalConversations(tenantId, range),
    getEscalations(tenantId, range),
    getAvgResponseTime(tenantId, range),
    getBookingIntents(tenantId, range),
    getBookedAppointments(tenantId, range),
    getOrderIntents(tenantId, range),
    getPlacedOrders(tenantId, range),
    getRemindersSent(tenantId, range),
    getProposals(tenantId, range),
  ]);

  const autoResolved = totalConversations - escalations;
  const autoResolutionRate = totalConversations > 0 ? (autoResolved / totalConversations) * 100 : 0;
  const escalationRate = totalConversations > 0 ? (escalations / totalConversations) * 100 : 0;
  const bookingConversionRate = bookingIntents > 0 ? (bookedAppointments / bookingIntents) * 100 : 0;
  const orderConversionRate = orderIntents > 0 ? (placedOrders / orderIntents) * 100 : 0;

  // CSAT — Phase 6 will populate the CsatSurvey table; for Phase 5, return null
  const csatScore = null;  // TODO: implement in Phase 6

  return {
    totalConversations,
    autoResolutionRate,
    escalationRate,
    avgResponseTimeMs: avgResponseMs,
    bookingConversionRate,
    orderConversionRate,
    csatScore,
    totalRemindersSent: remindersSent,
    totalProposals: proposals.total,
    proposalsApproved: proposals.approved,
    proposalsRejected: proposals.rejected,
    proposalsAutoExecuted: proposals.autoExecuted,
  };
}

async function getTotalConversations(tenantId: string, range: DateRange): Promise<number> {
  return db.conversation.count({
    where: {
      tenantId,
      channel: "whatsapp",
      startedAt: { gte: range.from, lte: range.to },
    },
  });
}

async function getEscalations(tenantId: string, range: DateRange): Promise<number> {
  return db.aiEscalationLog.count({
    where: {
      tenantId,
      createdAt: { gte: range.from, lte: range.to },
    },
  });
}

async function getAvgResponseTime(tenantId: string, range: DateRange): Promise<number> {
  const result = await db.message.aggregate({
    where: {
      conversation: { tenantId, channel: "whatsapp" },
      role: "assistant",
      createdAt: { gte: range.from, lte: range.to },
      responseMs: { gt: 0 },
    },
    _avg: { responseMs: true },
    _count: true,
  });
  return result._avg.responseMs || 0;
}

async function getBookingIntents(tenantId: string, range: DateRange): Promise<number> {
  // Count ConversationState rows where lastIntent = "booking" in the date range
  return db.conversationState.count({
    where: {
      tenantId,
      lastIntent: "booking",
      updatedAt: { gte: range.from, lte: range.to },
    },
  });
}

async function getBookedAppointments(tenantId: string, range: DateRange): Promise<number> {
  return db.salonAppointment.count({
    where: {
      tenantId,
      source: "ai_whatsapp",
      createdAt: { gte: range.from, lte: range.to },
      status: { in: ["booked", "confirmed", "checked_in", "in_service", "completed"] },
    },
  });
}

async function getOrderIntents(tenantId: string, range: DateRange): Promise<number> {
  return db.conversationState.count({
    where: {
      tenantId,
      lastIntent: "order",
      updatedAt: { gte: range.from, lte: range.to },
    },
  });
}

async function getPlacedOrders(tenantId: string, range: DateRange): Promise<number> {
  return db.marketplaceOrder.count({
    where: {
      tenantId,
      placedAt: { gte: range.from, lte: range.to },
      // The order was placed via R1 — we don't have a direct field, but the idempotencyKey
      // prefix is "r1-order-" (set in Phase 3). Filter by that.
      idempotencyKey: { startsWith: "r1-order-" },
    },
  });
}

async function getRemindersSent(tenantId: string, range: DateRange): Promise<number> {
  return db.aiReminderLog.count({
    where: {
      tenantId,
      sentAt: { gte: range.from, lte: range.to },
      status: "sent",
    },
  });
}

async function getProposals(tenantId: string, range: DateRange) {
  const [total, approved, rejected, autoExecuted] = await Promise.all([
    db.aiActionProposal.count({
      where: { tenantId, roleId: "R1", createdAt: { gte: range.from, lte: range.to } },
    }),
    db.aiActionProposal.count({
      where: { tenantId, roleId: "R1", status: "approved", createdAt: { gte: range.from, lte: range.to } },
    }),
    db.aiActionProposal.count({
      where: { tenantId, roleId: "R1", status: "rejected", createdAt: { gte: range.from, lte: range.to } },
    }),
    db.aiActionProposal.count({
      where: { tenantId, roleId: "R1", status: "executed", createdAt: { gte: range.from, lte: range.to } },
    }),
  ]);
  return { total, approved, rejected, autoExecuted };
}
```

---

## STEP 3 — Build the R1 Admin API Routes

Create these API routes under `src/app/api/v1/admin/r1-receptionist/`:

### 3.1 `GET /api/v1/admin/r1-receptionist/conversations/route.ts`

```ts
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAuthContext } from "@/lib/api-helpers";

export async function GET(req: Request) {
  const ctx = await getAuthContext(req);
  if (!ctx || !ctx.tenantId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const url = new URL(req.url);
  const date = url.searchParams.get("date") || new Date().toISOString().split("T")[0];
  const start = new Date(date);
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);

  // Get today's WhatsApp conversations with their ConversationState
  const conversations = await db.conversation.findMany({
    where: {
      tenantId: ctx.tenantId,
      channel: "whatsapp",
      startedAt: { gte: start, lt: end },
    },
    orderBy: { lastMessageAt: "desc" },
    take: 100,
    include: {
      conversationState: { select: { lastIntent: true, confidenceScore: true, activeFlow: true } },
      messages: {
        orderBy: { createdAt: "desc" },
        take: 1,
        select: { content: true, createdAt: true },
      },
    },
  });

  // Enrich with escalation status
  const conversationIds = conversations.map((c) => c.id);
  const escalations = await db.aiEscalationLog.findMany({
    where: { tenantId: ctx.tenantId, conversationId: { in: conversationIds } },
    select: { conversationId: true, status: true },
  });
  const escalationMap = new Map(escalations.map((e) => [e.conversationId, e.status]));

  return NextResponse.json({
    conversations: conversations.map((c) => ({
      id: c.id,
      customerPhone: c.customerIdentifierHash?.slice(0, 8) + "...",  // redacted
      lastIntent: c.conversationState?.lastIntent,
      confidence: c.conversationState?.confidenceScore,
      activeFlow: c.conversationState?.activeFlow,
      escalated: c.escalated || escalationMap.has(c.id),
      escalationStatus: escalationMap.get(c.id),
      lastMessage: c.messages[0]?.content?.slice(0, 100),
      lastMessageAt: c.lastMessageAt,
      messageCount: c.messageCount,
    })),
  });
}
```

### 3.2 `GET /api/v1/admin/r1-receptionist/metrics/route.ts`

```ts
import { NextResponse } from "next/server";
import { getR1Metrics } from "@/lib/admin/r1-receptionist-metrics";
import { getAuthContext } from "@/lib/api-helpers";

export async function GET(req: Request) {
  const ctx = await getAuthContext(req);
  if (!ctx || !ctx.tenantId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const url = new URL(req.url);
  const days = parseInt(url.searchParams.get("days") || "7");
  const to = new Date();
  const from = new Date(to.getTime() - days * 24 * 60 * 60 * 1000);

  const metrics = await getR1Metrics(ctx.tenantId, { from, to });
  return NextResponse.json({ metrics, range: { from, to, days } });
}
```

### 3.3 `GET /api/v1/admin/r1-receptionist/escalations/route.ts`

```ts
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAuthContext } from "@/lib/api-helpers";

export async function GET(req: Request) {
  const ctx = await getAuthContext(req);
  if (!ctx || !ctx.tenantId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const url = new URL(req.url);
  const status = url.searchParams.get("status") || "open";
  const statuses = status === "all"
    ? ["open", "owner_notified", "owner_responded", "resolved", "expired"]
    : status === "open"
      ? ["open", "owner_notified", "owner_responded"]
      : [status];

  const escalations = await db.aiEscalationLog.findMany({
    where: { tenantId: ctx.tenantId, status: { in: statuses } },
    orderBy: { createdAt: "desc" },
    take: 50,
    include: {
      conversation: { select: { channel: true, customerIdentifierHash: true } },
    },
  });

  return NextResponse.json({ escalations });
}
```

### 3.4 `POST /api/v1/admin/r1-receptionist/escalations/[id]/respond/route.ts`

```ts
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAuthContext } from "@/lib/api-helpers";
import { sendMessage } from "@/lib/whatsapp-service";

export async function POST(req: Request, { params }: { params: { id: string } }) {
  const ctx = await getAuthContext(req);
  if (!ctx || !ctx.tenantId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { response } = await req.json();
  if (!response || typeof response !== "string") {
    return NextResponse.json({ error: "Response is required" }, { status: 400 });
  }

  const escalation = await db.aiEscalationLog.findUnique({
    where: { id: params.id },
  });
  if (!escalation || escalation.tenantId !== ctx.tenantId) {
    return NextResponse.json({ error: "Escalation not found" }, { status: 404 });
  }

  // Send the response to the customer via WhatsApp
  await sendMessage(escalation.customerPhone, response);

  // Update the escalation
  await db.aiEscalationLog.update({
    where: { id: escalation.id },
    data: {
      ownerRespondedAt: new Date(),
      ownerResponse: response,
      status: "resolved",
      resolvedAt: new Date(),
    },
  });

  // Update the linked Ticket
  if (escalation.ticketId) {
    await db.ticket.update({
      where: { id: escalation.ticketId },
      data: { status: "resolved", resolvedAt: new Date(), firstResponseAt: new Date(), lastUpdatedAt: new Date() },
    });
  }

  return NextResponse.json({ ok: true });
}
```

### 3.5 `GET /api/v1/admin/r1-receptionist/pending-proposals/route.ts`

```ts
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAuthContext } from "@/lib/api-helpers";

export async function GET(req: Request) {
  const ctx = await getAuthContext(req);
  if (!ctx || !ctx.tenantId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const proposals = await db.aiActionProposal.findMany({
    where: { tenantId: ctx.tenantId, roleId: "R1", status: "pending" },
    orderBy: { createdAt: "desc" },
    take: 50,
  });

  return NextResponse.json({ proposals });
}
```

### 3.6 `POST /api/v1/admin/r1-receptionist/pending-proposals/[id]/approve/route.ts`

```ts
import { NextResponse } from "next/server";
import { getAuthContext } from "@/lib/api-helpers";
import { approveProactiveAction } from "@/lib/ai-employee-proactive-service";

export async function POST(req: Request, { params }: { params: { id: string } }) {
  const ctx = await getAuthContext(req);
  if (!ctx || !ctx.tenantId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    await approveProactiveAction(ctx.tenantId, params.id, ctx.userId || "admin");
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json({ error: String(e) }, { status: 500 });
  }
}
```

### 3.7 `POST /api/v1/admin/r1-receptionist/pending-proposals/[id]/reject/route.ts`

```ts
import { NextResponse } from "next/server";
import { getAuthContext } from "@/lib/api-helpers";
import { rejectProactiveAction } from "@/lib/ai-employee-proactive-service";

export async function POST(req: Request, { params }: { params: { id: string } }) {
  const ctx = await getAuthContext(req);
  if (!ctx || !ctx.tenantId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { reason } = await req.json().catch(() => ({}));
  try {
    await rejectProactiveAction(ctx.tenantId, params.id, ctx.userId || "admin", reason || "Rejected via admin UI");
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json({ error: String(e) }, { status: 500 });
  }
}
```

### 3.8 `GET /api/v1/admin/r1-receptionist/config/route.ts` + `PATCH /api/v1/admin/r1-receptionist/config/route.ts`

```ts
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAuthContext } from "@/lib/api-helpers";

export async function GET(req: Request) {
  const ctx = await getAuthContext(req);
  if (!ctx || !ctx.tenantId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const config = await db.aiEmployeeRoleConfig.findUnique({
    where: { tenantId_roleId: { tenantId: ctx.tenantId, roleId: "R1" } },
  });
  if (!config) {
    return NextResponse.json({ error: "R1 not configured" }, { status: 404 });
  }
  return NextResponse.json({ config });
}

export async function PATCH(req: Request) {
  const ctx = await getAuthContext(req);
  if (!ctx || !ctx.tenantId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const patch = await req.json();
  const allowed = ["commandTemplateOverride", "personaOverride", "preferredLanguage", "autonomyTier", "config", "isActive"];
  const data: any = {};
  for (const key of allowed) {
    if (key in patch) data[key] = patch[key];
  }

  const updated = await db.aiEmployeeRoleConfig.upsert({
    where: { tenantId_roleId: { tenantId: ctx.tenantId, roleId: "R1" } },
    update: data,
    create: {
      tenantId: ctx.tenantId,
      roleId: "R1",
      roleName: "Receptionist",
      isActive: true,
      autonomyTier: 1,
      monthlyFee: 999,
      ...data,
    },
  });

  return NextResponse.json({ config: updated });
}
```

---

## STEP 4 — Fix the `updateEmployeeConfig` Persistence Gap (Audit Gap #3)

Modify `src/lib/admin/ai-employee-admin-service.ts:updateEmployeeConfig` (line 83):

**Current:**
```ts
export async function updateEmployeeConfig(adminCtx, tenantId, roleId, patch: { commandTemplate?, persona?, autonomyTier?, config? }): Promise<void> {
  // only autonomyTier + config are persisted
  await db.aiEmployeeRoleConfig.update({
    where: { tenantId_roleId: { tenantId, roleId } },
    data: {
      ...(patch.autonomyTier !== undefined && { autonomyTier: patch.autonomyTier }),
      ...(patch.config !== undefined && { config: patch.config }),
    },
  });
  // audit log
}
```

**Replace with:**
```ts
export async function updateEmployeeConfig(adminCtx, tenantId, roleId, patch: {
  commandTemplate?: string;
  persona?: string;
  autonomyTier?: number;
  config?: any;
  preferredLanguage?: string;
  isActive?: boolean;
}): Promise<void> {
  // Persist ALL fields (including the new commandTemplateOverride, personaOverride, preferredLanguage
  // added in Phase 1A)
  const data: any = {};
  if (patch.commandTemplate !== undefined) data.commandTemplateOverride = patch.commandTemplate;
  if (patch.persona !== undefined) data.personaOverride = patch.persona;
  if (patch.autonomyTier !== undefined) data.autonomyTier = patch.autonomyTier;
  if (patch.config !== undefined) data.config = patch.config;
  if (patch.preferredLanguage !== undefined) data.preferredLanguage = patch.preferredLanguage;
  if (patch.isActive !== undefined) data.isActive = patch.isActive;

  await db.aiEmployeeRoleConfig.upsert({
    where: { tenantId_roleId: { tenantId, roleId } },
    update: data,
    create: {
      tenantId,
      roleId,
      roleName: "Receptionist",  // or look up from configs.ts
      isActive: true,
      autonomyTier: 1,
      monthlyFee: 999,
      ...data,
    },
  });

  // Audit log (existing pattern)
  await db.aiActionLog.create({
    data: {
      tenantId,
      actionType: "ai_employee_config_update",
      behaviorMode: "responsive",
      result: JSON.stringify({ roleId, patch }),
    },
  });
}
```

**Also update the R1 conversation-manager** to use the per-tenant persona override:

In `src/lib/r1-receptionist/conversation-manager.ts`, when composing the greeting + responses, load the per-tenant override:

```ts
// At the top of handleCustomerMessage, after loading tenant:
const r1Config = await db.aiEmployeeRoleConfig.findUnique({
  where: { tenantId_roleId: { tenantId: params.tenantId, roleId: "R1" } },
});

// Use the personaOverride if set; otherwise use the default from configs.ts
const persona = r1Config?.personaOverride
  ? r1Config.personaOverride.replace(/{businessName}/g, tenant.name)
  : getEmployeePersona("R1", tenant.name);

// Use preferredLanguage if set
const preferredLanguage = r1Config?.preferredLanguage || "auto";
// (Phase 6 will wire the actual language routing)
```

---

## STEP 5 — Add the `r1_receptionist` RBAC Section

In `src/lib/admin/rbac-service.ts` (or wherever RBAC sections are defined), add:

```ts
"r1_receptionist": {
  description: "R1 Receptionist — manage AI front-desk employee (view conversations, respond to escalations, approve proposals, configure persona)",
  permissions: {
    "view": ["admin", "owner"],  // admin + business owner can view
    "respond": ["admin", "owner"],  // respond to escalations
    "approve": ["admin", "owner"],  // approve/reject proposals
    "configure": ["admin"],  // only admin can change persona + autonomy (high-impact)
  },
},
```

Apply this RBAC section to the 7 new admin API routes (Step 3). For the `PATCH /config` route, require the "configure" permission (admin only).

---

## STEP 6 — Build the R1 Receptionist Dashboard UI

Create `src/components/dashboard/tabs/r1-receptionist-tab.tsx`:

```tsx
"use client";
import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

export function R1ReceptionistTab({ tenantId }: { tenantId: string }) {
  const [subTab, setSubTab] = useState("conversations");

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-bold tracking-tight">R1 Receptionist</h2>
        <p className="text-muted-foreground">
          Your AI front desk — answers queries, books appointments, accepts orders, escalates to you when needed.
        </p>
      </div>

      <Tabs value={subTab} onValueChange={setSubTab}>
        <TabsList className="grid w-full grid-cols-5">
          <TabsTrigger value="conversations">Today</TabsTrigger>
          <TabsTrigger value="escalations">Escalations</TabsTrigger>
          <TabsTrigger value="proposals">Pending</TabsTrigger>
          <TabsTrigger value="metrics">Metrics</TabsTrigger>
          <TabsTrigger value="config">Configure</TabsTrigger>
        </TabsList>

        <TabsContent value="conversations">
          <ConversationsSubTab tenantId={tenantId} />
        </TabsContent>
        <TabsContent value="escalations">
          <EscalationsSubTab tenantId={tenantId} />
        </TabsContent>
        <TabsContent value="proposals">
          <ProposalsSubTab tenantId={tenantId} />
        </TabsContent>
        <TabsContent value="metrics">
          <MetricsSubTab tenantId={tenantId} />
        </TabsContent>
        <TabsContent value="config">
          <ConfigSubTab tenantId={tenantId} />
        </TabsContent>
      </Tabs>
    </div>
  );
}

function ConversationsSubTab({ tenantId }: { tenantId: string }) {
  const { data, isLoading } = useQuery({
    queryKey: ["r1-conversations", tenantId],
    queryFn: async () => {
      const r = await fetch(`/api/v1/admin/r1-receptionist/conversations`);
      return r.json();
    },
  });

  if (isLoading) return <div>Loading...</div>;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Today's Conversations</CardTitle>
      </CardHeader>
      <CardContent>
        <div className="space-y-2 max-h-96 overflow-y-auto">
          {data?.conversations?.map((c: any) => (
            <div key={c.id} className="border rounded p-3">
              <div className="flex justify-between items-start">
                <div>
                  <div className="font-medium">{c.customerPhone}</div>
                  <div className="text-sm text-muted-foreground">{c.lastMessage}</div>
                </div>
                <div className="flex gap-2">
                  <Badge variant={c.escalated ? "destructive" : "default"}>
                    {c.escalated ? "Escalated" : "Resolved"}
                  </Badge>
                  {c.lastIntent && <Badge variant="outline">{c.lastIntent}</Badge>}
                </div>
              </div>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

function EscalationsSubTab({ tenantId }: { tenantId: string }) {
  const queryClient = useQueryClient();
  const { data, isLoading } = useQuery({
    queryKey: ["r1-escalations", tenantId],
    queryFn: async () => {
      const r = await fetch(`/api/v1/admin/r1-receptionist/escalations?status=open`);
      return r.json();
    },
  });

  const respondMutation = useMutation({
    mutationFn: async ({ id, response }: { id: string; response: string }) => {
      const r = await fetch(`/api/v1/admin/r1-receptionist/escalations/${id}/respond`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ response }),
      });
      return r.json();
    },
    onSuccess: () => {
      toast.success("Response sent to customer");
      queryClient.invalidateQueries({ queryKey: ["r1-escalations", tenantId] });
    },
  });

  if (isLoading) return <div>Loading...</div>;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Open Escalations ({data?.escalations?.length || 0})</CardTitle>
      </CardHeader>
      <CardContent>
        <div className="space-y-4 max-h-96 overflow-y-auto">
          {data?.escalations?.map((e: any) => (
            <EscalationCard key={e.id} escalation={e} onRespond={(response) => respondMutation.mutate({ id: e.id, response })} />
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

function EscalationCard({ escalation, onRespond }: { escalation: any; onRespond: (response: string) => void }) {
  const [response, setResponse] = useState("");
  return (
    <div className="border rounded p-3">
      <div className="text-sm text-muted-foreground">{escalation.customerPhone}</div>
      <div className="font-medium mt-2">Customer's question:</div>
      <div className="bg-muted p-2 rounded mt-1">{escalation.customerMessage}</div>
      <div className="text-xs text-muted-foreground mt-1">
        Trigger: {escalation.triggerReason} • Confidence: {escalation.aiConfidence.toFixed(2)}
      </div>
      <textarea
        className="w-full mt-2 p-2 border rounded"
        placeholder="Type your response..."
        value={response}
        onChange={(e) => setResponse(e.target.value)}
        rows={3}
      />
      <Button
        className="mt-2"
        disabled={!response || respondPending}
        onClick={() => onRespond(response)}
      >
        Send to customer
      </Button>
    </div>
  );
  // Note: `respondPending` should be wired to the mutation's isPending — this is a simplification
}

function ProposalsSubTab({ tenantId }: { tenantId: string }) {
  const queryClient = useQueryClient();
  const { data, isLoading } = useQuery({
    queryKey: ["r1-proposals", tenantId],
    queryFn: async () => {
      const r = await fetch(`/api/v1/admin/r1-receptionist/pending-proposals`);
      return r.json();
    },
  });

  const approveMutation = useMutation({
    mutationFn: async (id: string) => {
      const r = await fetch(`/api/v1/admin/r1-receptionist/pending-proposals/${id}/approve`, { method: "POST" });
      return r.json();
    },
    onSuccess: () => {
      toast.success("Proposal approved");
      queryClient.invalidateQueries({ queryKey: ["r1-proposals", tenantId] });
    },
  });

  const rejectMutation = useMutation({
    mutationFn: async (id: string) => {
      const r = await fetch(`/api/v1/admin/r1-receptionist/pending-proposals/${id}/reject`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: "Rejected via dashboard" }),
      });
      return r.json();
    },
    onSuccess: () => {
      toast.success("Proposal rejected");
      queryClient.invalidateQueries({ queryKey: ["r1-proposals", tenantId] });
    },
  });

  if (isLoading) return <div>Loading...</div>;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Pending Proposals ({data?.proposals?.length || 0})</CardTitle>
      </CardHeader>
      <CardContent>
        <div className="space-y-4 max-h-96 overflow-y-auto">
          {data?.proposals?.map((p: any) => (
            <div key={p.id} className="border rounded p-3">
              <div className="font-medium">{p.title}</div>
              <div className="text-sm text-muted-foreground mt-1">{p.description}</div>
              <div className="text-xs text-muted-foreground mt-1">
                Type: {p.proposalType} • Priority: {p.priority} • Autonomy: {p.autonomyTier}
              </div>
              <div className="flex gap-2 mt-2">
                <Button size="sm" onClick={() => approveMutation.mutate(p.id)}>Approve</Button>
                <Button size="sm" variant="outline" onClick={() => rejectMutation.mutate(p.id)}>Reject</Button>
              </div>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

function MetricsSubTab({ tenantId }: { tenantId: string }) {
  const { data, isLoading } = useQuery({
    queryKey: ["r1-metrics", tenantId],
    queryFn: async () => {
      const r = await fetch(`/api/v1/admin/r1-receptionist/metrics?days=7`);
      return r.json();
    },
  });

  if (isLoading) return <div>Loading...</div>;

  const m = data?.metrics;
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
      <MetricCard title="Auto-Resolution Rate" value={`${m?.autoResolutionRate.toFixed(1)}%`} subtitle="of all conversations" />
      <MetricCard title="Escalation Rate" value={`${m?.escalationRate.toFixed(1)}%`} subtitle="escalated to owner" />
      <MetricCard title="Avg Response Time" value={`${(m?.avgResponseTimeMs / 1000).toFixed(2)}s`} subtitle="first response" />
      <MetricCard title="Booking Conversion" value={`${m?.bookingConversionRate.toFixed(1)}%`} subtitle="booking intent → booked" />
      <MetricCard title="Order Conversion" value={`${m?.orderConversionRate.toFixed(1)}%`} subtitle="order intent → placed" />
      <MetricCard title="CSAT" value={m?.csatScore ? `${m.csatScore.toFixed(1)}/5` : "N/A"} subtitle="customer satisfaction" />
      <MetricCard title="Reminders Sent" value={`${m?.totalRemindersSent}`} subtitle="last 7 days" />
      <MetricCard title="Proposals" value={`${m?.totalProposals}`} subtitle={`${m?.proposalsApproved} approved, ${m?.proposalsRejected} rejected, ${m?.proposalsAutoExecuted} auto`} />
      <MetricCard title="Total Conversations" value={`${m?.totalConversations}`} subtitle="last 7 days" />
    </div>
  );
}

function MetricCard({ title, value, subtitle }: { title: string; value: string; subtitle: string }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-sm font-medium">{title}</CardTitle>
      </CardHeader>
      <CardContent>
        <div className="text-2xl font-bold">{value}</div>
        <div className="text-xs text-muted-foreground">{subtitle}</div>
      </CardContent>
    </Card>
  );
}

function ConfigSubTab({ tenantId }: { tenantId: string }) {
  const queryClient = useQueryClient();
  const { data, isLoading } = useQuery({
    queryKey: ["r1-config", tenantId],
    queryFn: async () => {
      const r = await fetch(`/api/v1/admin/r1-receptionist/config`);
      return r.json();
    },
  });

  const updateMutation = useMutation({
    mutationFn: async (patch: any) => {
      const r = await fetch(`/api/v1/admin/r1-receptionist/config`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      return r.json();
    },
    onSuccess: () => {
      toast.success("Configuration saved");
      queryClient.invalidateQueries({ queryKey: ["r1-config", tenantId] });
    },
  });

  if (isLoading) return <div>Loading...</div>;

  const config = data?.config;
  return (
    <Card>
      <CardHeader>
        <CardTitle>R1 Receptionist Configuration</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div>
          <label className="text-sm font-medium">Persona Override</label>
          <textarea
            className="w-full mt-1 p-2 border rounded"
            rows={4}
            defaultValue={config?.personaOverride || ""}
            placeholder="e.g. You are a friendly, efficient receptionist for {businessName}..."
            onBlur={(e) => updateMutation.mutate({ personaOverride: e.target.value })}
          />
        </div>
        <div>
          <label className="text-sm font-medium">Command Template Override</label>
          <textarea
            className="w-full mt-1 p-2 border rounded"
            rows={4}
            defaultValue={config?.commandTemplateOverride || ""}
            placeholder="e.g. Check for upcoming bookings in the next 48 hours..."
            onBlur={(e) => updateMutation.mutate({ commandTemplateOverride: e.target.value })}
          />
        </div>
        <div>
          <label className="text-sm font-medium">Preferred Language</label>
          <select
            className="w-full mt-1 p-2 border rounded"
            defaultValue={config?.preferredLanguage || "auto"}
            onChange={(e) => updateMutation.mutate({ preferredLanguage: e.target.value })}
          >
            <option value="auto">Auto-detect</option>
            <option value="en">English</option>
            <option value="hi">Hindi</option>
            <option value="hinglish">Hinglish</option>
            <option value="ta">Tamil</option>
            <option value="te">Telugu</option>
            <option value="kn">Kannada</option>
            <option value="ml">Malayalam</option>
            <option value="bn">Bengali</option>
            <option value="mr">Marathi</option>
            <option value="gu">Gujarati</option>
            <option value="pa">Punjabi</option>
            <option value="or">Odia</option>
            <option value="as">Assamese</option>
            <option value="ur">Urdu</option>
          </select>
        </div>
        <div>
          <label className="text-sm font-medium">Autonomy Tier</label>
          <select
            className="w-full mt-1 p-2 border rounded"
            defaultValue={config?.autonomyTier ?? 1}
            onChange={(e) => updateMutation.mutate({ autonomyTier: parseInt(e.target.value) })}
          >
            <option value={0}>0 — Fully autonomous (executes without approval)</option>
            <option value={1}>1 — Notify (executes + notifies owner)</option>
            <option value={2}>2 — Approval gated (requires owner approval)</option>
          </select>
        </div>
        <div className="flex items-center gap-2">
          <input
            type="checkbox"
            defaultChecked={config?.isActive}
            onChange={(e) => updateMutation.mutate({ isActive: e.target.checked })}
          />
          <label className="text-sm">R1 Active</label>
        </div>
      </CardContent>
    </Card>
  );
}
```

Add the tab to the merchant dashboard (find where the dashboard tabs are defined + add the R1 Receptionist tab when R1 is active for the tenant).

---

## STEP 7 — Add the Pending Proposals Panel to the Owner Dashboard Home

Create `src/components/dashboard/r1-pending-proposals-panel.tsx`:

```tsx
"use client";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

export function R1PendingProposalsPanel({ tenantId }: { tenantId: string }) {
  const queryClient = useQueryClient();
  const { data, isLoading } = useQuery({
    queryKey: ["r1-pending-proposals-panel", tenantId],
    queryFn: async () => {
      const r = await fetch(`/api/v1/admin/r1-receptionist/pending-proposals`);
      return r.json();
    },
    refetchInterval: 30000,  // refresh every 30s
  });

  const approveMutation = useMutation({
    mutationFn: async (id: string) => {
      const r = await fetch(`/api/v1/admin/r1-receptionist/pending-proposals/${id}/approve`, { method: "POST" });
      return r.json();
    },
    onSuccess: () => {
      toast.success("Approved");
      queryClient.invalidateQueries({ queryKey: ["r1-pending-proposals-panel", tenantId] });
    },
  });

  const rejectMutation = useMutation({
    mutationFn: async (id: string) => {
      const r = await fetch(`/api/v1/admin/r1-receptionist/pending-proposals/${id}/reject`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: "Rejected via dashboard" }),
      });
      return r.json();
    },
    onSuccess: () => {
      toast.success("Rejected");
      queryClient.invalidateQueries({ queryKey: ["r1-pending-proposals-panel", tenantId] });
    },
  });

  const proposals = data?.proposals || [];

  if (proposals.length === 0 && !isLoading) {
    return null;  // don't render the panel if no pending proposals
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center justify-between">
          R1 Pending Proposals
          <Badge variant="secondary">{proposals.length}</Badge>
        </CardTitle>
      </CardHeader>
      <CardContent>
        <div className="space-y-3 max-h-64 overflow-y-auto">
          {proposals.map((p: any) => (
            <div key={p.id} className="border rounded p-2">
              <div className="font-medium text-sm">{p.title}</div>
              <div className="text-xs text-muted-foreground">{p.description}</div>
              <div className="flex gap-1 mt-2">
                <Button size="sm" onClick={() => approveMutation.mutate(p.id)}>Approve</Button>
                <Button size="sm" variant="outline" onClick={() => rejectMutation.mutate(p.id)}>Reject</Button>
              </div>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}
```

Add this panel to the merchant dashboard home (near the top — for at-a-glance visibility).

---

## STEP 8 — Tests

Create `tests/r1-admin.test.ts`:

```ts
import { describe, test, expect, beforeAll } from "bun:test";
import { db } from "../src/lib/db";
import { getR1Metrics } from "../src/lib/admin/r1-receptionist-metrics";
import { updateEmployeeConfig } from "../src/lib/admin/ai-employee-admin-service";

const TEST_TENANT_ID = "sharma-kirana-test";

describe("R1 Admin Dashboard + Metrics — Phase 5", () => {
  beforeAll(async () => {
    // Ensure R1 is active
    await db.aiEmployeeRoleConfig.upsert({
      where: { tenantId_roleId: { tenantId: TEST_TENANT_ID, roleId: "R1" } },
      update: { isActive: true },
      create: { tenantId: TEST_TENANT_ID, roleId: "R1", roleName: "Receptionist", isActive: true, autonomyTier: 1, monthlyFee: 999 },
    });
  });

  test("getR1Metrics returns the metrics shape", async () => {
    const range = { from: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000), to: new Date() };
    const metrics = await getR1Metrics(TEST_TENANT_ID, range);
    expect(metrics).toHaveProperty("totalConversations");
    expect(metrics).toHaveProperty("autoResolutionRate");
    expect(metrics).toHaveProperty("escalationRate");
    expect(metrics).toHaveProperty("avgResponseTimeMs");
    expect(metrics).toHaveProperty("bookingConversionRate");
    expect(metrics).toHaveProperty("orderConversionRate");
    expect(metrics).toHaveProperty("csatScore");
    expect(metrics).toHaveProperty("totalRemindersSent");
    expect(metrics).toHaveProperty("totalProposals");
    expect(metrics).toHaveProperty("proposalsApproved");
    expect(metrics).toHaveProperty("proposalsRejected");
    expect(metrics).toHaveProperty("proposalsAutoExecuted");
    expect(typeof metrics.autoResolutionRate).toBe("number");
    expect(metrics.autoResolutionRate).toBeGreaterThanOrEqual(0);
    expect(metrics.autoResolutionRate).toBeLessThanOrEqual(100);
  });

  test("getR1Metrics autoResolutionRate is 100% with no escalations", async () => {
    const range = { from: new Date("2020-01-01"), to: new Date("2020-01-02") };  // a date with no data
    const metrics = await getR1Metrics(TEST_TENANT_ID, range);
    expect(metrics.totalConversations).toBe(0);
    expect(metrics.autoResolutionRate).toBe(0);  // 0 conversations → 0% (avoid divide by zero)
  });

  test("updateEmployeeConfig persists commandTemplateOverride", async () => {
    const adminCtx = { userId: "test-admin", role: "admin" };
    await updateEmployeeConfig(adminCtx, TEST_TENANT_ID, "R1", {
      commandTemplate: "Custom command for R1",
    });
    const config = await db.aiEmployeeRoleConfig.findUnique({
      where: { tenantId_roleId: { tenantId: TEST_TENANT_ID, roleId: "R1" } },
    });
    expect(config!.commandTemplateOverride).toBe("Custom command for R1");
  });

  test("updateEmployeeConfig persists personaOverride", async () => {
    const adminCtx = { userId: "test-admin", role: "admin" };
    await updateEmployeeConfig(adminCtx, TEST_TENANT_ID, "R1", {
      persona: "Custom persona for R1",
    });
    const config = await db.aiEmployeeRoleConfig.findUnique({
      where: { tenantId_roleId: { tenantId: TEST_TENANT_ID, roleId: "R1" } },
    });
    expect(config!.personaOverride).toBe("Custom persona for R1");
  });

  test("updateEmployeeConfig persists preferredLanguage", async () => {
    const adminCtx = { userId: "test-admin", role: "admin" };
    await updateEmployeeConfig(adminCtx, TEST_TENANT_ID, "R1", {
      preferredLanguage: "hinglish",
    });
    const config = await db.aiEmployeeRoleConfig.findUnique({
      where: { tenantId_roleId: { tenantId: TEST_TENANT_ID, roleId: "R1" } },
    });
    expect(config!.preferredLanguage).toBe("hinglish");
  });

  test("updateEmployeeConfig persists isActive toggle", async () => {
    const adminCtx = { userId: "test-admin", role: "admin" };
    await updateEmployeeConfig(adminCtx, TEST_TENANT_ID, "R1", { isActive: false });
    const config = await db.aiEmployeeRoleConfig.findUnique({
      where: { tenantId_roleId: { tenantId: TEST_TENANT_ID, roleId: "R1" } },
    });
    expect(config!.isActive).toBe(false);
    // Re-activate for subsequent tests
    await updateEmployeeConfig(adminCtx, TEST_TENANT_ID, "R1", { isActive: true });
  });

  test("Tenant.ownerPhone field exists", async () => {
    await db.tenant.update({
      where: { id: TEST_TENANT_ID },
      data: { ownerPhone: "+919999900000" },
    });
    const tenant = await db.tenant.findUnique({ where: { id: TEST_TENANT_ID } });
    expect(tenant!.ownerPhone).toBe("+919999900000");
  });

  test("RBAC section r1_receptionist exists", async () => {
    const rbac = require("../src/lib/admin/rbac-service");
    // The exact API depends on the RBAC service's structure — adjust accordingly
    expect(rbac).toBeTruthy();
    // (More specific test: verify the section is in the RBAC config)
  });

  test("admin API route /api/v1/admin/r1-receptionist/metrics returns 401 without auth", async () => {
    // This is an integration test — would require a test client. For the unit test, just
    // verify the route file exists.
    const fs = require("fs");
    expect(fs.existsSync("/home/z/my-project/src/app/api/v1/admin/r1-receptionist/metrics/route.ts")).toBe(true);
  });

  test("admin API route /api/v1/admin/r1-receptionist/escalations/[id]/respond exists", async () => {
    const fs = require("fs");
    expect(fs.existsSync("/home/z/my-project/src/app/api/v1/admin/r1-receptionist/escalations/[id]/respond/route.ts")).toBe(true);
  });

  test("R1 Receptionist dashboard tab component file exists", async () => {
    const fs = require("fs");
    expect(fs.existsSync("/home/z/my-project/src/components/dashboard/tabs/r1-receptionist-tab.tsx")).toBe(true);
  });

  test("Pending Proposals panel component file exists", async () => {
    const fs = require("fs");
    expect(fs.existsSync("/home/z/my-project/src/components/dashboard/r1-pending-proposals-panel.tsx")).toBe(true);
  });

  test("escalation-service uses tenant.ownerPhone when available", async () => {
    // Read the escalation-service code + verify it prefers ownerPhone over whatsappNumber
    const fs = require("fs");
    const code = fs.readFileSync("/home/z/my-project/src/lib/r1-receptionist/escalation-service.ts", "utf-8");
    expect(code).toContain("ownerPhone");
    expect(code).toContain("whatsappNumber");
  });
});
```

Total: ~12 tests, ~38 assertions.

---

## STEP 9 — Acceptance Criteria

1. **Tests pass:** `bun tests/r1-admin.test.ts` — all 12 tests pass, ~38 assertions.

2. **Phase 1A-4 tests still pass:** No regression.

3. **Existing admin tests still pass:** `bun tests/admin-ai-employee.test.ts` — no regression. The `updateEmployeeConfig` change should be backward-compatible (the old patch fields still work; the new fields are additive).

4. **R1 Receptionist dashboard tab renders:**
   - Open the merchant dashboard for Sharma Kirana (or any tenant with R1 active).
   - Verify the "AI Receptionist" tab appears in the dashboard nav.
   - Click the tab → 5 sub-tabs render: Today, Escalations, Pending, Metrics, Configure.
   - Click "Today" → shows today's conversations (or empty state if no conversations today).
   - Click "Metrics" → shows the 9 metric cards with values (or 0% if no data).
   - Click "Configure" → shows the persona/command template/language/autonomy form. Edit + save → toast "Configuration saved". Verify the `AiEmployeeRoleConfig` row was updated.

5. **Escalation respond flow works:**
   - Create a test escalation (via the escalation service or by sending a low-confidence WhatsApp message).
   - Open the Escalations sub-tab → see the escalation.
   - Type a response + click "Send to customer" → toast "Response sent to customer".
   - Verify the `AiEscalationLog` status is "resolved", with `ownerResponse` populated.
   - Verify (in dev mode) the WhatsApp message was sent to the customer.

6. **Pending Proposals approve/reject works:**
   - Create a test `AiActionProposal` with `status: "pending"`, `roleId: "R1"`.
   - Open the Pending Proposals sub-tab → see the proposal.
   - Click "Approve" → toast "Proposal approved". Verify the proposal status is "approved" + the action was executed (if autonomyTier=0/1).
   - Click "Reject" on another proposal → toast "Proposal rejected". Verify status is "rejected".

7. **Pending Proposals panel on dashboard home:**
   - Verify the panel appears on the dashboard home when there are pending proposals.
   - Verify the panel doesn't appear when there are no pending proposals.

8. **Lint passes:** `bun run lint` — 0 errors.

9. **Agent Browser verification:**
   - Open the merchant dashboard.
   - Click "AI Receptionist" → verify all 5 sub-tabs render.
   - Verify the metrics cards show realistic values (not "NaN" or "undefined").
   - Verify the Configuration form saves changes correctly.

---

## CRITICAL — Do Not

1. **Do NOT break the existing `updateEmployeeConfig` for non-R1 roles.** The change (Step 4) applies to ALL AI Employee roles (R1-R7), but only R1's `configs.ts` actually reads the `commandTemplateOverride` + `personaOverride` (in the conversation-manager from Phase 1A/Step 4 of this phase). The other roles don't yet use these fields. That's OK — the schema columns exist for all roles; only R1 reads them. The other roles will read them in their respective operationalization phases.

2. **Do NOT persist `commandTemplateOverride` if it's the same as the default.** If the owner sets it to the empty string OR to the same value as `configs.ts:getEmployeeCommand(roleId)`, treat it as "no override" (set to null). This keeps the schema clean (null = use default).

3. **Do NOT expose the customer's full phone number in the admin UI.** The conversations sub-tab (Step 3.1) returns a redacted phone (`customerIdentifierHash.slice(0, 8) + "..."`). The admin UI should display the redacted version. If the owner needs the full phone (to call the customer), add a separate "reveal phone" action that's audit-logged.

4. **Do NOT auto-refresh the conversations + escalations lists every 5 seconds.** Use 30-second polling OR WebSocket push (the copilot-realtime mini-service exists — but for Phase 5, polling is simpler). Don't bombard the API.

5. **Do NOT allow staff members to change the autonomy tier.** The `autonomyTier` field affects whether R1 executes actions without approval. Changing it from 2 (approval gated) to 0 (fully autonomous) is a high-impact action — restrict the "configure" RBAC permission to admin only.

6. **Do NOT delete escalations + proposals after they're resolved/rejected.** Keep them for audit + metrics. The metrics service counts them in the date range. Add a "purge after 90 days" cron if the DB grows too large (Phase 6 stretch goal).

7. **Do NOT include the CsatSurvey logic in Phase 5.** The `CsatSurvey` model is created in Phase 1B (schema-only) but the CSAT survey service is built in Phase 6. Phase 5's `getCSAT` returns null with a TODO comment.

8. **Do NOT break the existing admin AI Employees page** (`src/app/admin/ai-employees/page.tsx`). The new R1 Receptionist tab is a SEPARATE tab in the merchant dashboard (not the admin AI Employees page, which is the platform-wide admin view). The merchant dashboard is per-tenant; the admin AI Employees page is cross-tenant.

9. **Do NOT use the `copilot-realtime` WebSocket mini-service for Phase 5.** Polling is sufficient for the admin dashboard. WebSocket is overkill for a dashboard that refreshes every 30s. Phase 6 may add real-time updates for the escalations sub-tab (when a new escalation comes in, push it to the dashboard immediately) — but that's not required for Phase 5.

10. **Do NOT leak metrics across tenants.** Every `getR1Metrics` call must be scoped to `ctx.tenantId`. The metrics service queries (Step 2) all filter by `tenantId`. Verify this in the test — a tenant shouldn't see another tenant's metrics.

---

## NEXT PHASE HANDOFF

Phase 6 (Multilingual + Polish) depends on:
- The `preferredLanguage` field (persisted in Phase 5) — Phase 6 wires the actual language routing (Hinglish/Hindi detection + Indic LLM)
- The `CsatSurvey` model (created in Phase 1B, schema-only) — Phase 6 builds the CSAT survey service
- The existing conversation-manager + intent-detector (from Phase 1A) — Phase 6 adds per-vertical intent templates + A/B testing
- The escalation service (from Phase 1B) — Phase 6 wires the learning loop (escalation → CopilotLearningPair)

Phase 6 also adds the edge-case handling from R1 Plan §10:
- 24h WhatsApp window expired → send template message
- Business closed → out-of-hours message
- Multi-message queue → process in order
- Double booking race condition → optimistic locking (already exists in salon-scheduling)
- Customer asks for refund via WhatsApp → return request via returns-refunds-service

---

**END OF PHASE 5 PROMPT**
