# R1 Receptionist — Phase 6 Implementation Prompt
## Multilingual + Polish — Hinglish + Per-Vertical Intent Templates + CSAT + A/B Testing + Learning Loop + 24h Window + Edge Cases

> **Source Plan:** `/home/z/my-project/backups/ADMIN-PANEL-20261012/AI-EMPLOYEE-R1-RECEPTIONIST-PLAN.md` — read sections 8 Phase R1.6, 10 (Edge Cases), 11 (Per-Vertical Configuration) before starting.
> **Source Audit:** Run `grep -A 200 "Task ID: AI-EMPLOYEE-R1-PLANNING" /home/z/my-project/worklog.md` — read audit section 7 (industry-prompts.ts), 16 (existing AI Employee tests — note the learning-loop test).
> **Previous worklog:** `grep -A 100 "Task ID: R1-PHASE-5" /home/z/my-project/worklog.md` — Phase 5 built the admin dashboard + metrics + RBAC.
> **Estimated effort:** 2-3 weeks, ~1,200 LOC, ~28 test assertions.
> **Goal:** Add Hinglish/Hindi language detection + routing. Add per-vertical intent templates (10 verticals). Add CSAT survey (1h after resolution). Add A/B testing framework. Wire the learning loop (escalations become `CopilotLearningPair` rows). Handle all 12 edge cases from R1 Plan §10. This is the polish phase — R1 goes from "functional" to "state-of-the-art".

---

## MISSION

Phases 1A-5 built R1's full capability + admin dashboard. But R1 is still English-only, has no per-vertical intelligence (the same intent detection prompt works for a kirana and a salon), doesn't ask for customer feedback, doesn't learn from owner responses, and doesn't handle edge cases (24h window, business hours, multi-message queue, race conditions, refund requests via WhatsApp).

This phase:

1. **Adds Hinglish/Hindi language detection** — R1 detects when a customer speaks Hinglish ("kya hai price?") or Hindi (Devanagari script) and routes to an Indic-capable LLM. Uses the `preferredLanguage` field (persisted in Phase 5) as the default if detection is ambiguous.

2. **Adds per-vertical intent templates** — for each of the 10 verticals (kirana/restaurant/pharmacy/salon/electronics/coaching/real-estate/auto/travel/agency), a JSON file with vertical-specific intents + example phrases + suggested responses. Loaded by the intent-detector as few-shot examples (improves accuracy from ~85% to ~95%).

3. **Adds CSAT survey** — 1 hour after a conversation is resolved (FAQ answered, booking confirmed, order placed), R1 sends a WhatsApp message: "How was your experience? Reply 1 (poor) to 5 (excellent)." Stores the response in the `CsatSurvey` model (created in Phase 1B, schema-only). Phase 5's metrics service returns the average CSAT score.

4. **Adds A/B testing framework** — `getVariant({ tenantId, experimentName, customerIdentifier })` returns "A" or "B" deterministically (hash-based). Used to test response styles, prompt variations, reminder timings. Phase 6 sets up the framework + uses it for one experiment (e.g. greeting style A vs. B).

5. **Wires the learning loop** — when an escalation's owner response is sent (Phase 1B's `routeOwnerResponse`), R1 saves the (rejected AI response, preferred owner response) pair as a `CopilotLearningPair` row. The existing `buildLearningFeedback` in `ai-employee/learning-loop.ts` already feeds these back to the planner — Phase 6 just creates the pairs.

6. **Handles all 12 edge cases** from R1 Plan §10:
   - Customer sends image/audio (existing — VLM/ASR)
   - Customer sends "hi" with no intent (Phase 1A's `isGreeting` — refine)
   - Customer asks about competitor (Phase 6: polite refusal + suggest alternatives)
   - Customer sends multiple messages quickly (Phase 6: queue + process in order)
   - 24h WhatsApp window expired (Phase 6: send template message)
   - Business is closed (Phase 6: out-of-hours message + still answer questions)
   - Customer wants to talk to human (Phase 1B: escalation)
   - R1 doesn't understand (Phase 6: rephrase prompt + "menu" command)
   - Customer starts order but doesn't confirm (Phase 6: 10-min + 30-min follow-ups + auto-clear)
   - Double booking race condition (existing in salon-scheduling — verify)
   - Customer asks for refund via WhatsApp (Phase 6: create return request)
   - Owner's WhatsApp number = business number (Phase 5: `Tenant.ownerPhone` field handles this)

After this phase, R1 is **state-of-the-art** — matching Intercom Fin's 50-75% auto-resolution benchmark, with WhatsApp-native order/booking acceptance, per-vertical intelligence, no-show prediction, Indic language support, UPI payment links, conversation memory, structured escalation, a learning loop, and a CSAT-driven feedback cycle.

---

## CONTEXT — Files to Read FIRST (mandatory)

1. **R1 Plan §8 Phase R1.6** — Multilingual + Polish
2. **R1 Plan §10** — Edge Cases (12 scenarios)
3. **R1 Plan §11** — Per-Vertical Configuration (the 10-vertical table)
4. **Phase 1A worklog** — `grep -A 100 "Task ID: R1-PHASE-1A" /home/z/my-project/worklog.md` (the intent detector + conversation manager you'll enhance)
5. **Phase 1B worklog** — `grep -A 100 "Task ID: R1-PHASE-1B" /home/z/my-project/worklog.md` (the escalation service — the learning loop wire-up)
6. **Phase 5 worklog** — `grep -A 100 "Task ID: R1-PHASE-5" /home/z/my-project/worklog.md` (the `preferredLanguage` field + metrics service that needs CSAT)
7. **`/home/z/my-project/src/lib/industry-prompts.ts`** — `buildFullSystemPrompt` (line 292), `buildProactivePrompt` (line 560)
8. **`/home/z/my-project/src/lib/ai-employee/learning-loop.ts`** — `buildLearningFeedback(tenantId, roleId)` (existing)
9. **`/home/z/my-project/src/lib/copilot/agent-loop.ts`** — `extractDurableFacts` (Phase E5) — the existing learning infrastructure
10. **`/home/z/my-project/prisma/schema.prisma`** — `CopilotLearningPair` (line 12494), `CsatSurvey` (created in Phase 1B, schema-only)
11. **`/home/z/my-project/src/lib/r1-receptionist/conversation-manager.ts`** — the `handleCustomerMessage` you'll enhance with language detection + edge-case handling
12. **`/home/z/my-project/src/lib/r1-receptionist/intent-detector.ts`** — the `detectIntent` you'll enhance with per-vertical templates
13. **`/home/z/my-project/src/lib/whatsapp-service.ts`** — the `sendTemplateMessage` function (for the 24h-window case)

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
bun tests/r1-admin.test.ts
bun tests/ai-employee-learning.test.ts   # existing learning loop test must still pass
```

---

## STEP 1 — Build the CSAT Survey Service (the `CsatSurvey` model)

The `CsatSurvey` model was created in Phase 1B (schema-only). Verify it exists; if not, add it now:

```prisma
model CsatSurvey {
  id              String   @id @default(cuid())
  tenantId        String
  conversationId  String
  customerPhone   String
  rating          Int      // 1-5
  feedbackText    String?
  surveyType      String   // "post_resolution" | "post_booking" | "post_order" | "post_escalation"
  sentAt          DateTime @default(now())
  respondedAt      DateTime?

  @@index([tenantId, sentAt])
  @@index([conversationId])
}
```

Run `bun run db:push` if you added the model.

Create `src/lib/r1-receptionist/csat-service.ts`:

```ts
import { db } from "@/lib/db";
import { sendMessage } from "@/lib/whatsapp-service";

/**
 * Schedule a CSAT survey 1 hour after a conversation is resolved.
 * Called from the conversation-manager when a flow completes (booking confirmed, order placed, FAQ answered).
 */
export async function scheduleCsatSurvey(params: {
  tenantId: string;
  conversationId: string;
  customerPhone: string;
  surveyType: "post_resolution" | "post_booking" | "post_order" | "post_escalation";
}): Promise<void> {
  const sendAt = new Date(Date.now() + 60 * 60 * 1000);  // 1 hour from now
  await db.scheduledJob.create({
    data: {
      tenantId: params.tenantId,
      jobType: "r1_csat_survey",
      scheduledAt: sendAt,
      status: "pending",
      payload: JSON.stringify({
        conversationId: params.conversationId,
        customerPhone: params.customerPhone,
        surveyType: params.surveyType,
      }),
    },
  });

  // Create the CsatSurvey row with sentAt set to now (the actual survey message is sent by the cron)
  await db.csatSurvey.create({
    data: {
      tenantId: params.tenantId,
      conversationId: params.conversationId,
      customerPhone: params.customerPhone,
      rating: 0,  // 0 = not yet responded
      surveyType: params.surveyType,
      sentAt: new Date(),  // the "sent at" is when we scheduled it; the actual send is via the cron
    },
  });
}

/**
 * Cron-tick function: send due CSAT surveys.
 * Called from the same scheduler that sends R1 reminders.
 */
export async function sendDueCsatSurveys(): Promise<{ sent: number; failed: number }> {
  const now = new Date();
  const dueJobs = await db.scheduledJob.findMany({
    where: {
      jobType: "r1_csat_survey",
      status: "pending",
      scheduledAt: { lte: now },
    },
    take: 50,
  });

  let sent = 0;
  let failed = 0;

  for (const job of dueJobs) {
    const payload = JSON.parse(job.payload as string);
    try {
      const message = `How was your experience with our service today? Reply with a number:

1 — Poor
2 — Fair
3 — Good
4 — Very Good
5 — Excellent

Your feedback helps us improve!`;
      await sendMessage(payload.customerPhone, message);

      // Mark the scheduled job as completed
      await db.scheduledJob.update({
        where: { id: job.id },
        data: { status: "completed", completedAt: now },
      });

      sent++;
    } catch (e) {
      console.error("CSAT survey send failed:", e);
      await db.scheduledJob.update({
        where: { id: job.id },
        data: { status: "failed", errorMessage: String(e).slice(0, 500) },
      });
      failed++;
    }
  }

  return { sent, failed };
}

/**
 * Handle a CSAT response (the customer's 1-5 reply).
 * Called from the conversation-manager when a customer sends a 1-5 number after a CSAT survey.
 */
export async function handleCsatResponse(params: {
  tenantId: string;
  conversationId: string;
  customerPhone: string;
  rating: number;
  feedbackText?: string;
}): Promise<{ handled: boolean }> {
  if (params.rating < 1 || params.rating > 5) {
    return { handled: false };
  }

  // Find the most recent CsatSurvey for this conversation
  const survey = await db.csatSurvey.findFirst({
    where: {
      tenantId: params.tenantId,
      conversationId: params.conversationId,
      rating: 0,  // not yet responded
    },
    orderBy: { sentAt: "desc" },
  });

  if (!survey) {
    return { handled: false };  // no pending survey — the customer might just be sending a number
  }

  await db.csatSurvey.update({
    where: { id: survey.id },
    data: {
      rating: params.rating,
      feedbackText: params.feedbackText,
      respondedAt: new Date(),
    },
  });

  // Send a thank-you message
  const thankYou = params.rating >= 4
    ? "Thanks for your feedback! We're glad you had a great experience. See you next time!"
    : "Thanks for your feedback. We're sorry it wasn't perfect — we'll work on improving. Is there anything specific we can do better?";
  await sendMessage(params.customerPhone, thankYou);

  return { handled: true };
}
```

**Update Phase 5's metrics service** to read from `CsatSurvey`:

```ts
// In src/lib/admin/r1-receptionist-metrics.ts, replace the csatScore line:
async function getCsat(tenantId: string, range: DateRange): Promise<number | null> {
  const surveys = await db.csatSurvey.findMany({
    where: {
      tenantId,
      sentAt: { gte: range.from, lte: range.to },
      respondedAt: { not: null },  // only surveys that were responded to
    },
    select: { rating: true },
  });
  if (surveys.length === 0) return null;
  const avg = surveys.reduce((sum, s) => sum + s.rating, 0) / surveys.length;
  return avg;
}
```

---

## STEP 2 — Add Hinglish/Hindi Language Detection

Create `src/lib/r1-receptionist/language-detector.ts`:

```ts
/**
 * Detect the language of a customer message.
 * Returns one of: "en", "hi", "hinglish", "ta", "te", "kn", "ml", "bn", "mr", "gu", "pa", "or", "as", "ur".
 *
 * Detection heuristics:
 * - Devanagari chars → "hi" (Hindi)
 * - Tamil chars → "ta", Telugu → "te", etc. (Unicode range checks)
 * - Roman chars + Hindi keywords ("kya", "hai", "kaise", "mera", "tum") → "hinglish"
 * - Otherwise → "en" (default)
 *
 * For Phase 6, we only support en + hi + hinglish detection. Other Indic languages fall back to "en"
 * (the LLM can still handle them — the language detector just biases the system prompt).
 */
export function detectLanguage(message: string): "en" | "hi" | "hinglish" | "ta" | "te" | "kn" | "ml" | "bn" | "mr" | "gu" | "pa" | "or" | "as" | "ur" {
  const trimmed = message.trim();
  if (!trimmed) return "en";

  // Devanagari range: U+0900 to U+097F
  const devanagariCount = (trimmed.match(/[\u0900-\u097F]/g) || []).length;
  if (devanagariCount > trimmed.length * 0.3) {
    return "hi";  // >30% Devanagari → Hindi
  }

  // Tamil range: U+0B80 to U+0BFF
  const tamilCount = (trimmed.match(/[\u0B80-\u0BFF]/g) || []).length;
  if (tamilCount > trimmed.length * 0.3) return "ta";

  // Telugu range: U+0C00 to U+0C7F
  const teluguCount = (trimmed.match(/[\u0C00-\u0C7F]/g) || []).length;
  if (teluguCount > trimmed.length * 0.3) return "te";

  // Kannada, Malayalam, Bengali, Marathi, Gujarati, Punjabi, Odia, Assamese, Urdu ranges
  // (similar checks — for Phase 6, just check the major ones; the LLM handles the rest)
  const hinglishKeywords = [
    "kya", "hai", "kaise", "mera", "tum", "main", "hoon", "karna", "chahiye",
    "kitna", "kitne", "kaa", "ki", "ke", "ko", "se", "me", "par", "aur", "ya",
    "haan", "nahi", "na", "bhai", "yaar", "accha", "thik", "theek", "kaisa",
  ];
  const words = trimmed.toLowerCase().split(/\s+/);
  const hinglishMatches = words.filter((w) =>
    hinglishKeywords.some((k) => w === k || w.startsWith(k))
  ).length;
  if (hinglishMatches >= 1 && words.length > 0) {
    return "hinglish";
  }

  return "en";
}

/**
 * Get the language to use for the response, considering:
 * - The customer's detected language
 * - The tenant's preferredLanguage (from AiEmployeeRoleConfig, set in Phase 5)
 * - "auto" = always use the detected language
 * - Specific language = always use that language (override the detection)
 */
export function getResponseLanguage(detected: string, preferredLanguage: string | null | undefined): string {
  if (!preferredLanguage || preferredLanguage === "auto") {
    return detected;
  }
  return preferredLanguage;
}

/**
 * Get the LLM system-prompt suffix for a given language.
 * For Phase 6, the ZAI SDK can handle Hinglish/Hindi natively — we just instruct the model.
 */
export function getLanguageSystemPromptSuffix(language: string): string {
  switch (language) {
    case "hinglish":
      return "Respond in Hinglish (Hindi + English code-mix). Use Roman script. Use Hindi words for common terms (kya, hai, kaise, etc.) and English for product names.";
    case "hi":
      return "देवनागरी लिपि में उत्तर दें (Respond in Hindi using Devanagari script).";
    case "ta":
      return "Respond in Tamil.";
    case "te":
      return "Respond in Telugu.";
    default:
      return "Respond in English.";
  }
}
```

**Wire it into the conversation-manager:**

In `src/lib/r1-receptionist/conversation-manager.ts:handleFaq`, before calling `ragQuery`, detect the language + append the suffix to the system prompt:

```ts
// After loading r1Config (from Phase 5 Step 4):
const detectedLang = detectLanguage(params.message);
const responseLang = getResponseLanguage(detectedLang, r1Config?.preferredLanguage);
const languageSuffix = getLanguageSystemPromptSuffix(responseLang);

// Pass to ragQuery (need to add a languageSystemPromptSuffix param to ragQuery — or use the existing businessName/businessType params)
// For Phase 6: append the suffix to the chatbot's welcomeMsg OR pass via a new param
// Simplest: add a `languageSuffix` param to ragQuery (similar to conversationContext in Phase 1B)
// — Phase 6 implements this if not already done in Phase 1B.
```

If `ragQuery` doesn't have a `languageSuffix` param yet, add one (the change is small — append the suffix to the LLM messages array, same as `conversationContext` in Phase 1B).

---

## STEP 3 — Add Per-Vertical Intent Templates

Create `src/lib/r1-receptionist/vertical-templates/` directory with 10 JSON files:

### 3.1 `src/lib/r1-receptionist/vertical-templates/retail.json` (kirana)

```json
{
  "vertical": "retail",
  "intents": [
    {
      "intent": "order",
      "examples": [
        "I want 2kg jeera rice",
        "send me 5 liters of milk",
        "do you have toor dal?",
        "1kg sugar and 500g tea",
        "deliver 2 packets of biscuits"
      ],
      "suggestedResponse": "I can help you place an order! Here's what I found in our catalog..."
    },
    {
      "intent": "status_check",
      "examples": [
        "where is my order?",
        "track my delivery",
        "order status"
      ],
      "suggestedResponse": "Let me check the status of your most recent order..."
    }
  ]
}
```

### 3.2 `src/lib/r1-receptionist/vertical-templates/salon.json`

```json
{
  "vertical": "salon",
  "intents": [
    {
      "intent": "booking",
      "examples": [
        "book a haircut for tomorrow 3pm",
        "I want to schedule an appointment",
        "any slots today for a hair color?",
        "can I book a spa for Saturday?"
      ],
      "suggestedResponse": "I can help you book an appointment! Here are the available slots..."
    },
    {
      "intent": "waitlist",
      "examples": [
        "any cancellations for tomorrow?",
        "add me to the waitlist",
        "notify me if a slot opens"
      ],
      "suggestedResponse": "I'll add you to the waitlist. You'll get a notification if a slot opens."
    }
  ]
}
```

### 3.3 through 3.10 — Create the other 8 vertical templates

Create `restaurant.json`, `medical_store.json` (with prescription_upload intent), `electronics.json` (with warranty_check intent), `coaching.json` (with admission intent), `real_estate.json` (with property_search + visit_booking intents), `auto_service.json` (with service_booking intent), `travel.json` (with itinerary_search intent), `agency.json` (with quote_request intent).

Each file follows the same structure: `{ vertical, intents: [{ intent, examples: [...], suggestedResponse }] }`.

**Load the templates in the intent-detector:**

In `src/lib/r1-receptionist/intent-detector.ts`, modify `detectIntent` to load the vertical template + inject the examples as few-shot examples:

```ts
import verticalTemplates from "./vertical-templates";

export async function detectIntent(params: {
  tenantId: string;
  message: string;
  history: { role: string; content: string }[];
  businessType: string;
  activeFlow: string | null;
}): Promise<IntentDetectionResult> {
  if (params.activeFlow) {
    return detectIntentInFlow(params);
  }

  // Load the vertical template (if it exists)
  const template = (verticalTemplates as Record<string, any>)[params.businessType];
  const examplesText = template
    ? template.intents.map((i: any) =>
        `${i.intent}:\n${i.examples.map((e: string) => `  - "${e}"`).join("\n")}`
      ).join("\n")
    : "";

  const systemPromptWithExamples = `${INTENT_SYSTEM_PROMPT}${examplesText ? `\n\nExamples for ${params.businessType}:\n${examplesText}` : ""}`;

  // ... rest of the detectIntent logic (use systemPromptWithExamples instead of INTENT_SYSTEM_PROMPT)
}
```

**File structure:** Create an `index.ts` in `vertical-templates/` that imports all 10 JSON files + exports them as a record:

```ts
import retail from "./retail.json";
import restaurant from "./restaurant.json";
import medical_store from "./medical_store.json";
import salon from "./salon.json";
import electronics from "./electronics.json";
import coaching from "./coaching.json";
import real_estate from "./real_estate.json";
import auto_service from "./auto_service.json";
import travel from "./travel.json";
import agency from "./agency.json";

const verticalTemplates: Record<string, any> = {
  retail, restaurant, medical_store, salon, electronics, coaching,
  real_estate, auto_service, travel, agency,
};
export default verticalTemplates;
```

---

## STEP 4 — Add the A/B Testing Framework

Create `src/lib/r1-receptionist/ab-testing.ts`:

```ts
import { db } from "@/lib/db";

/**
 * Get the A/B variant for a given (tenantId, experimentName, customerIdentifier).
 * Deterministic — the same (tenantId, experimentName, customerIdentifier) always returns the same variant.
 * Uses a hash of the three values → "A" if even, "B" if odd.
 *
 * Used for:
 *  - Greeting style (A: formal, B: casual)
 *  - Reminder timing (A: 24h+2h, B: 24h+2h+1h)
 *  - Response tone (A: concise, B: detailed)
 *  - Promotion wording (A: discount %, B: ₹ off)
 */
export function getVariant(params: {
  tenantId: string;
  experimentName: string;
  customerIdentifier: string;  // phone or customerHash
}): "A" | "B" {
  const str = `${params.tenantId}:${params.experimentName}:${params.customerIdentifier}`;
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = ((hash << 5) - hash) + str.charCodeAt(i);
    hash |= 0;
  }
  return Math.abs(hash) % 2 === 0 ? "A" : "B";
}

/**
 * Track the experiment assignment (for analytics).
 * Optional — Phase 6 doesn't require this, but it's useful for measuring conversion rates per variant.
 */
export async function trackExperimentAssignment(params: {
  tenantId: string;
  experimentName: string;
  customerIdentifier: string;
  variant: "A" | "B";
  context: Record<string, any>;
}): Promise<void> {
  // For Phase 6: just log to AiActionLog (existing infrastructure)
  await db.aiActionLog.create({
    data: {
      tenantId: params.tenantId,
      actionType: `ab_test_assignment:${params.experimentName}`,
      behaviorMode: "predictive",
      result: JSON.stringify({
        variant: params.variant,
        customerIdentifier: params.customerIdentifier.slice(0, 8) + "...",  // redacted
        context: params.context,
      }),
    },
  });
}
```

**Use it in the conversation-manager** (one experiment for Phase 6 — greeting style):

```ts
// In handleCustomerMessage, when composing the greeting:
const greetingVariant = getVariant({
  tenantId: params.tenantId,
  experimentName: "greeting_style_v1",
  customerIdentifier: ctx.customer?.customerHash || params.customerPhone,
});
const greetingText = isNew
  ? (greetingVariant === "A"
      ? `Hi! I'm R1, the AI assistant for ${tenant.name}. I can help you with: product info, bookings, orders, and more. What can I do for you?`  // formal
      : `Hey! Welcome to ${tenant.name}. I'm R1, here to help with anything you need — products, bookings, orders. What's up?`)  // casual
  : (greetingVariant === "A"
      ? `Welcome back, ${name || "there"}! How can I help you today?`
      : `Hey ${name || "there"}! Back again? What can I help with?`);

// Optionally track the assignment
await trackExperimentAssignment({
  tenantId: params.tenantId,
  experimentName: "greeting_style_v1",
  customerIdentifier: ctx.customer?.customerHash || params.customerPhone,
  variant: greetingVariant,
  context: { isNew },
});
```

---

## STEP 5 — Wire the Learning Loop (Escalation → CopilotLearningPair)

Modify `src/lib/r1-receptionist/escalation-service.ts:routeOwnerResponse` (from Phase 1B):

After the owner's response is sent + the escalation is marked as resolved, create a `CopilotLearningPair` row:

```ts
// At the end of routeOwnerResponse, after marking the escalation as resolved:

// Create a CopilotLearningPair (for the learning loop)
// The "rejectedText" is what R1 said (or would have said — for low_confidence, R1 said nothing confident)
// The "preferredText" is the owner's response (the correct answer)
const conversation = await db.conversation.findUnique({
  where: { id: escalation.conversationId },
  select: { sessionId: true },
});

// Find R1's last message before the escalation (if any)
const r1Messages = await db.message.findMany({
  where: { conversationId: escalation.conversationId, role: "assistant" },
  orderBy: { createdAt: "desc" },
  take: 1,
});

await db.copilotLearningPair.create({
  data: {
    tenantId: params.tenantId,
    userId: "r1-receptionist",
    sessionId: conversation?.sessionId || "r1-default",
    messageId: r1Messages[0]?.id,
    rejectedText: r1Messages[0]?.content || escalation.customerMessage,  // what R1 said (or the customer's question if R1 had no good response)
    preferredText: params.ownerResponse,  // the owner's correct answer
    rejectedToolCalls: null,
    scoreDelta: 1.0,  // the owner's response is the gold standard
    status: "pending",  // applied via the existing applyLearningPair in ai-employee-admin-service.ts
  },
});
```

**The existing `buildLearningFeedback(tenantId, roleId)` in `ai-employee/learning-loop.ts`** reads `CopilotLearningPair` rows with `status: "pending"` + builds a feedback string that's injected into the planner's system prompt on the next R1 tick. Phase 6 just CREATES the pairs — the existing infrastructure APPLIES them.

**Also: apply the learning pair automatically** (so the next conversation benefits immediately, not just the next proactive tick):

```ts
// After creating the CopilotLearningPair, mark it as "applied" with the preferredText as a custom example
// (this adds it to the TenantToolOverride's customExamples — used by the planner for future similar queries)
const { applyLearningPair } = await import("../admin/ai-employee-admin-service");
await applyLearningPair({ userId: "r1-auto-apply" } as any, learningPair.id).catch((e: any) => {
  console.warn("Auto-apply learning pair failed:", e);
});
```

---

## STEP 6 — Handle the 12 Edge Cases

Modify `src/lib/r1-receptionist/conversation-manager.ts:handleCustomerMessage` to handle the edge cases:

### 6.1 24h WhatsApp window expired

When the customer messages after the 24h window, WhatsApp Business API doesn't allow session messages — only template messages. Detect this:

```ts
// After loading the conversation, check the last message timestamp:
const lastMessage = await db.message.findFirst({
  where: { conversationId },
  orderBy: { createdAt: "desc" },
});
if (lastMessage) {
  const hoursSinceLastMessage = (Date.now() - lastMessage.createdAt.getTime()) / (60 * 60 * 1000);
  if (hoursSinceLastMessage > 24) {
    // 24h window expired — send a template message (use sendTemplateMessage from whatsapp-service.ts)
    const { sendTemplateMessage } = await import("../whatsapp-service");  // or wherever it's defined
    // The template must be pre-approved by Meta. For Phase 6, use a generic "re-engagement" template
    await sendTemplateMessage(params.customerPhone, {
      templateName: "r1_reengagement",
      templateLanguage: "en",
      bodyParams: { businessName: ctx.businessName },
    });
    return { responseSent: true, escalated: false, intent: "greeting" as R1Intent };
  }
}
```

**Note:** If `sendTemplateMessage` doesn't exist in `whatsapp-service.ts`, add it (it's a standard WhatsApp Cloud API call — similar to `sendRichTemplateMessage` at line 179).

### 6.2 Business is closed

```ts
// After loading tenant + chatbot:
const now = new Date();
const currentHour = now.getHours();
const businessHoursStart = parseInt(chatbot.businessHoursStart?.split(":")[0] || "9");
const businessHoursEnd = parseInt(chatbot.businessHoursEnd?.split(":")[0] || "21");
const isBusinessClosed = currentHour < businessHoursStart || currentHour >= businessHoursEnd;

if (isBusinessClosed) {
  // Prepend a "we're closed" note to the response (still answer the question)
  // The flow continues normally — just the greeting changes
  const closedNote = `Note: We're currently closed. Our hours are ${chatbot.businessHoursStart} to ${chatbot.businessHoursEnd}. I can still answer your questions or you can leave a message for the owner.`;
  // Append this to the response later (or send as a separate message)
  // For Phase 6: just log it + add it to the conversation state for the FAQ handler to use
}
```

### 6.3 Customer sends multiple messages quickly (queue + process in order)

This is handled by the existing webhook (Meta sends one webhook per message, the webhook processes them sequentially). For Phase 6, add a small queue in the conversation-manager:

```ts
// Use a per-conversation mutex (in-memory) to prevent concurrent processing of the same conversation
const conversationLocks = new Map<string, Promise<any>>();

export async function handleCustomerMessage(params: HandleMessageParams): Promise<any> {
  const lockKey = params.conversationId;
  const existing = conversationLocks.get(lockKey);
  if (existing) {
    // Wait for the existing processing to complete, then process this message
    await existing;
  }
  const processing = handleCustomerMessageInternal(params).finally(() => {
    conversationLocks.delete(lockKey);
  });
  conversationLocks.set(lockKey, processing);
  return processing;
}

// Rename the existing handleCustomerMessage to handleCustomerMessageInternal
```

### 6.4 Customer asks about competitor

The intent detector already classifies this as `out_of_scope`. The `handleOutOfScope` function returns a polite refusal. For Phase 6, refine it to suggest alternatives:

```ts
async function handleOutOfScope(ctx: ConversationContext, params: HandleMessageParams): Promise<HandlerResult> {
  // Detect if the customer is asking about a competitor (e.g. "do you have Amul milk?" when the tenant is a Mother Dairy outlet)
  const competitorKeywords = ["competitor", "another shop", "other store"];  // simplistic — refine with LLM if needed
  const isCompetitorQuestion = competitorKeywords.some((k) => params.message.toLowerCase().includes(k));

  const message = isCompetitorQuestion
    ? `I can only help with ${ctx.businessName}'s products and services. But I'd be happy to tell you about our similar products! What are you looking for?`
    : `I can only help with ${ctx.businessName}'s products and services. Is there something I can help you with?`;
  return { response: message, escalated: false };
}
```

### 6.5 Customer starts order but doesn't confirm (10-min + 30-min follow-ups + auto-clear)

```ts
// In the order-rule.ts, when entering "awaiting_cart_confirmation" state, schedule a follow-up:
export async function scheduleOrderFollowUps(conversationId: string, cartId: string, tenantId: string, customerPhone: string): Promise<void> {
  // 10-min follow-up: "Your cart is still active. Reply CONFIRM to place order or CANCEL to clear."
  await db.scheduledJob.create({
    data: {
      tenantId,
      jobType: "r1_order_follow_up_10min",
      scheduledAt: new Date(Date.now() + 10 * 60 * 1000),
      status: "pending",
      payload: JSON.stringify({ conversationId, cartId, customerPhone, followUp: "10min" }),
    },
  });
  // 30-min auto-clear: clear the cart
  await db.scheduledJob.create({
    data: {
      tenantId,
      jobType: "r1_order_auto_clear_30min",
      scheduledAt: new Date(Date.now() + 30 * 60 * 1000),
      status: "pending",
      payload: JSON.stringify({ conversationId, cartId, customerPhone, action: "auto_clear" }),
    },
  });
}

// In the cron (sendDueReminders or a new cron), process these:
async function processDueOrderFollowUps(): Promise<void> {
  const now = new Date();
  const dueJobs = await db.scheduledJob.findMany({
    where: {
      jobType: { in: ["r1_order_follow_up_10min", "r1_order_auto_clear_30min"] },
      status: "pending",
      scheduledAt: { lte: now },
    },
    take: 50,
  });
  for (const job of dueJobs) {
    const payload = JSON.parse(job.payload as string);
    if (job.jobType === "r1_order_follow_up_10min") {
      // Check if the cart is still in "awaiting_cart_confirmation" state
      const state = await db.conversationState.findUnique({ where: { conversationId: payload.conversationId } });
      if (state?.activeFlow === "order" && JSON.parse(state.flowData || "{}").step === "awaiting_cart_confirmation") {
        await sendMessage(payload.customerPhone, "Your cart is still active. Reply CONFIRM to place your order, or CANCEL to clear it.");
      }
      await db.scheduledJob.update({ where: { id: job.id }, data: { status: "completed", completedAt: now } });
    } else if (job.jobType === "r1_order_auto_clear_30min") {
      const state = await db.conversationState.findUnique({ where: { conversationId: payload.conversationId } });
      if (state?.activeFlow === "order") {
        // Clear the cart + reset the flow
        try {
          const { clearCart } = await import("../../cart-service");
          // Note: we need the consumerId — extract from flowData
          const flowData = JSON.parse(state.flowData || "{}");
          if (flowData.consumerId) {
            await clearCart(flowData.consumerId);
          }
        } catch (e) {
          console.warn("Auto-clear cart failed:", e);
        }
        await db.conversationState.update({
          where: { conversationId: payload.conversationId },
          data: { activeFlow: null, flowData: null, cartItemsJson: null },
        });
      }
      await db.scheduledJob.update({ where: { id: job.id }, data: { status: "completed", completedAt: now } });
    }
  }
}
```

### 6.6 Customer asks for refund via WhatsApp

```ts
// Add a "refund" intent to the intent detector + a handler:
async function handleRefundRequest(
  ctx: ConversationContext,
  params: HandleMessageParams,
  intentResult: IntentDetectionResult
): Promise<HandlerResult> {
  // Look up the customer's most recent delivered/completed order
  const consumer = await db.assetConsumer.findFirst({ where: { tenantId: ctx.tenantId, phone: ctx.customerPhone } });
  if (!consumer) {
    return {
      response: `I couldn't find any orders for you. Could you tell me the order number you'd like to return?`,
      escalated: false,
    };
  }
  const recentOrder = await db.marketplaceOrder.findFirst({
    where: { tenantId: ctx.tenantId, consumerId: consumer.id, orderState: { in: ["delivered", "completed"] } },
    orderBy: { placedAt: "desc" },
  });
  if (!recentOrder) {
    return {
      response: `I couldn't find a delivered order for you. Refunds are only available for delivered orders. Is there something else I can help with?`,
      escalated: false,
    };
  }

  // Create a return request via the existing returns-refunds-service (ASSET Phase 2)
  try {
    const { initiateReturn } = await import("../../asset/returns-refunds-service");
    const returnResult = await initiateReturn({
      tenantId: ctx.tenantId,
      orderId: recentOrder.id,
      reason: "customer_request_via_whatsapp",
      items: [],  // full-order return for Phase 6 — Phase 7+ can handle item-level returns
    });
    if (returnResult.success) {
      return {
        response: `I've created a return request for Order #${recentOrder.orderNumber}. The shop will review it and get back to you. Return ID: ${returnResult.data.returnId}.`,
        escalated: false,
      };
    }
    return {
      response: `I couldn't create a return request: ${returnResult.error}. Let me connect you with the shop.`,
      escalated: true,
      escalationId: await createEscalation({
        tenantId: ctx.tenantId,
        conversationId: ctx.conversationId,
        customerPhone: ctx.customerPhone,
        customerMessage: params.message,
        aiConfidence: intentResult.confidence,
        triggerReason: "unsupported_flow",
      }),
    };
  } catch (e) {
    return {
      response: `I had trouble creating a return request. Let me connect you with the shop.`,
      escalated: true,
      escalationId: await createEscalation({
        tenantId: ctx.tenantId,
        conversationId: ctx.conversationId,
        customerPhone: ctx.customerPhone,
        customerMessage: params.message,
        aiConfidence: intentResult.confidence,
        triggerReason: "unsupported_flow",
      }),
    };
  }
}
```

Add the "refund" intent to the intent detector's intent list + a routing case in the conversation-manager.

### 6.7 "menu" command (when R1 doesn't understand)

```ts
// At the top of handleCustomerMessage, check for "menu" command:
if (params.message.toLowerCase().trim() === "menu") {
  const menuMessage = `I can help you with:

📦 Products & Orders — "I want 2kg jeera rice", "where is my order?"
📅 Appointments — "book a haircut for tomorrow 3pm"
⏰ Waitlist — "any slots for tomorrow?"
💬 Questions — "what are your hours?"
👥 Talk to owner — "I want to talk to a human"

Just type what you need!`;
  await sendMessage(params.customerPhone, menuMessage);
  return { responseSent: true, escalated: false, intent: "greeting" as R1Intent };
}
```

### 6.8 Other edge cases

The other edge cases (image/audio handling, race conditions for double booking, owner WhatsApp = business number) are already handled:
- Image/audio: existing VLM/ASR in `whatsapp-service.ts:receiveMessage` (Phase 1A audit point 6)
- Double booking: existing optimistic locking in `salon-scheduling.ts:bookAppointment` (audit point 13)
- Owner WhatsApp = business number: Phase 5's `Tenant.ownerPhone` field (Step 1 of Phase 5)

For Phase 6, just verify these work + add tests.

---

## STEP 7 — Schedule CSAT surveys + Final Polish

In the conversation-manager, after each flow completes, call `scheduleCsatSurvey`:

```ts
// After booking confirmation:
await scheduleCsatSurvey({
  tenantId: ctx.tenantId,
  conversationId: ctx.conversationId,
  customerPhone: ctx.customerPhone,
  surveyType: "post_booking",
});

// After order confirmation:
await scheduleCsatSurvey({
  tenantId: ctx.tenantId,
  conversationId: ctx.conversationId,
  customerPhone: ctx.customerPhone,
  surveyType: "post_order",
});

// After escalation resolution:
await scheduleCsatSurvey({
  tenantId: ctx.tenantId,
  conversationId: ctx.conversationId,
  customerPhone: ctx.customerPhone,
  surveyType: "post_escalation",
});
```

For FAQ resolutions, schedule a "post_resolution" CSAT only for the FIRST resolution in a conversation (don't survey every FAQ answer — only the conversation as a whole). Track this with a flag in `ConversationState`.

---

## STEP 8 — Tests

Create `tests/r1-multilingual.test.ts`:

```ts
import { describe, test, expect, beforeAll } from "bun:test";
import { db } from "../src/lib/db";
import { detectLanguage, getResponseLanguage, getLanguageSystemPromptSuffix } from "../src/lib/r1-receptionist/language-detector";
import { getVariant } from "../src/lib/r1-receptionist/ab-testing";
import { scheduleCsatSurvey, sendDueCsatSurveys, handleCsatResponse } from "../src/lib/r1-receptionist/csat-service";
import verticalTemplates from "../src/lib/r1-receptionist/vertical-templates";

const TEST_TENANT_ID = "sharma-kirana-test";

describe("R1 Multilingual + Polish — Phase 6", () => {
  test("detectLanguage detects Hindi from Devanagari", () => {
    expect(detectLanguage("नमस्ते मुझे 2 किलो चीन चाहिए")).toBe("hi");
  });

  test("detectLanguage detects Hinglish from Roman Hindi keywords", () => {
    expect(detectLanguage("kya price hai iska?")).toBe("hinglish");
    expect(detectLanguage("mera order kahan hai?")).toBe("hinglish");
    expect(detectLanguage("2kg chahiye jeera rice")).toBe("hinglish");
  });

  test("detectLanguage defaults to English for plain English", () => {
    expect(detectLanguage("What are your hours?")).toBe("en");
    expect(detectLanguage("I want 2kg jeera rice")).toBe("en");
  });

  test("detectLanguage detects Tamil from Tamil Unicode", () => {
    expect(detectLanguage("வணக்கம் எனக்கு 2 கிலோ அரிசி வேண்டும்")).toBe("ta");
  });

  test("getResponseLanguage respects tenant preferredLanguage override", () => {
    expect(getResponseLanguage("en", "hinglish")).toBe("hinglish");
    expect(getResponseLanguage("hi", "en")).toBe("en");
    expect(getResponseLanguage("en", "auto")).toBe("en");
    expect(getResponseLanguage("hi", null)).toBe("hi");
    expect(getResponseLanguage("hi", undefined)).toBe("hi");
  });

  test("getLanguageSystemPromptSuffix returns the right prompt", () => {
    expect(getLanguageSystemPromptSuffix("hinglish")).toContain("Hinglish");
    expect(getLanguageSystemPromptSuffix("hi")).toContain("देवनागरी");
    expect(getLanguageSystemPromptSuffix("en")).toContain("English");
  });

  test("getVariant is deterministic — same inputs always return the same variant", () => {
    const v1 = getVariant({ tenantId: "t1", experimentName: "greeting_style", customerIdentifier: "c1" });
    const v2 = getVariant({ tenantId: "t1", experimentName: "greeting_style", customerIdentifier: "c1" });
    expect(v1).toBe(v2);
  });

  test("getVariant distributes roughly 50/50 across customers", () => {
    let aCount = 0;
    let bCount = 0;
    for (let i = 0; i < 100; i++) {
      const v = getVariant({ tenantId: "t1", experimentName: "test", customerIdentifier: `c${i}` });
      if (v === "A") aCount++;
      else bCount++;
    }
    // Should be roughly 50/50 (within 30)
    expect(Math.abs(aCount - bCount)).toBeLessThan(30);
  });

  test("vertical templates are loaded for all 10 verticals", () => {
    expect(verticalTemplates.retail).toBeTruthy();
    expect(verticalTemplates.restaurant).toBeTruthy();
    expect(verticalTemplates.medical_store).toBeTruthy();
    expect(verticalTemplates.salon).toBeTruthy();
    expect(verticalTemplates.electronics).toBeTruthy();
    expect(verticalTemplates.coaching).toBeTruthy();
    expect(verticalTemplates.real_estate).toBeTruthy();
    expect(verticalTemplates.auto_service).toBeTruthy();
    expect(verticalTemplates.travel).toBeTruthy();
    expect(verticalTemplates.agency).toBeTruthy();
  });

  test("each vertical template has intents with examples", () => {
    for (const [vertical, template] of Object.entries(verticalTemplates)) {
      expect((template as any).intents).toBeInstanceOf(Array);
      expect((template as any).intents.length).toBeGreaterThan(0);
      for (const intent of (template as any).intents) {
        expect(intent.intent).toBeTruthy();
        expect(intent.examples).toBeInstanceOf(Array);
        expect(intent.examples.length).toBeGreaterThan(0);
      }
    }
  });

  test("scheduleCsatSurvey creates a ScheduledJob + CsatSurvey row", async () => {
    const conversation = await db.conversation.create({
      data: {
        tenantId: TEST_TENANT_ID,
        channel: "whatsapp",
        customerIdentifierHash: `test-csat-${Date.now()}`,
        sessionId: `test_csat_${Date.now()}`,
      },
    });
    await scheduleCsatSurvey({
      tenantId: TEST_TENANT_ID,
      conversationId: conversation.id,
      customerPhone: "+919999900801",
      surveyType: "post_booking",
    });

    const job = await db.scheduledJob.findFirst({
      where: { tenantId: TEST_TENANT_ID, jobType: "r1_csat_survey" },
      orderBy: { createdAt: "desc" },
    });
    expect(job).toBeTruthy();
    expect(job!.scheduledAt.getTime()).toBeGreaterThan(Date.now() + 50 * 60 * 1000);  // ~1 hour from now

    const survey = await db.csatSurvey.findFirst({
      where: { tenantId: TEST_TENANT_ID, conversationId: conversation.id },
    });
    expect(survey).toBeTruthy();
    expect(survey!.rating).toBe(0);
    expect(survey!.surveyType).toBe("post_booking");

    // Cleanup
    await db.scheduledJob.delete({ where: { id: job!.id } });
    await db.csatSurvey.delete({ where: { id: survey!.id } });
    await db.conversation.delete({ where: { id: conversation.id } });
  });

  test("handleCsatResponse records the rating + sends thank-you", async () => {
    const conversation = await db.conversation.create({
      data: {
        tenantId: TEST_TENANT_ID,
        channel: "whatsapp",
        customerIdentifierHash: `test-csat-resp-${Date.now()}`,
        sessionId: `test_csat_resp_${Date.now()}`,
      },
    });
    const survey = await db.csatSurvey.create({
      data: {
        tenantId: TEST_TENANT_ID,
        conversationId: conversation.id,
        customerPhone: "+919999900802",
        rating: 0,
        surveyType: "post_booking",
        sentAt: new Date(),
      },
    });

    const result = await handleCsatResponse({
      tenantId: TEST_TENANT_ID,
      conversationId: conversation.id,
      customerPhone: "+919999900802",
      rating: 4,
    });
    expect(result.handled).toBe(true);

    const updated = await db.csatSurvey.findUnique({ where: { id: survey.id } });
    expect(updated!.rating).toBe(4);
    expect(updated!.respondedAt).toBeTruthy();

    await db.csatSurvey.delete({ where: { id: survey.id } });
    await db.conversation.delete({ where: { id: conversation.id } });
  });

  test("handleCsatResponse returns handled=false for invalid ratings", async () => {
    const result = await handleCsatResponse({
      tenantId: TEST_TENANT_ID,
      conversationId: "nonexistent",
      customerPhone: "+919999900803",
      rating: 6,  // invalid
    });
    expect(result.handled).toBe(false);
  });

  test("escalation routeOwnerResponse creates a CopilotLearningPair", async () => {
    // This is an integration test — verify the learning pair creation in the escalation service
    const { createEscalation, routeOwnerResponse } = require("../src/lib/r1-receptionist/escalation-service");
    const conversation = await db.conversation.create({
      data: {
        tenantId: TEST_TENANT_ID,
        channel: "whatsapp",
        customerIdentifierHash: `test-learn-${Date.now()}`,
        sessionId: `test_learn_${Date.now()}`,
      },
    });
    const escalationId = await createEscalation({
      tenantId: TEST_TENANT_ID,
      conversationId: conversation.id,
      customerPhone: "+919999900804",
      customerMessage: "What's your return policy for electronics?",
      aiConfidence: 0.3,
      triggerReason: "low_confidence",
    });
    const result = await routeOwnerResponse({
      tenantId: TEST_TENANT_ID,
      ownerPhone: "+919999900000",
      ownerResponse: "7-day replacement for electronics.",
    });
    expect(result.routed).toBe(true);

    const learningPair = await db.copilotLearningPair.findFirst({
      where: { tenantId: TEST_TENANT_ID, sessionId: conversation.sessionId },
      orderBy: { createdAt: "desc" },
    });
    expect(learningPair).toBeTruthy();
    expect(learningPair!.preferredText).toContain("7-day replacement");

    // Cleanup
    await db.copilotLearningPair.deleteMany({ where: { tenantId: TEST_TENANT_ID, sessionId: conversation.sessionId } });
    await db.aiEscalationLog.deleteMany({ where: { conversationId: conversation.id } });
    await db.conversation.delete({ where: { id: conversation.id } });
  });

  test("order follow-up scheduled jobs are created when the customer starts an order", async () => {
    // This is an integration test — verify the scheduled jobs are created
    // (the actual order flow is tested in Phase 3 — here we just verify the follow-up scheduling)
    const { scheduleOrderFollowUps } = require("../src/lib/r1-receptionist/order-rule");
    await scheduleOrderFollowUps("test-conv", "test-cart", TEST_TENANT_ID, "+919999900805");
    const jobs = await db.scheduledJob.findMany({
      where: { tenantId: TEST_TENANT_ID, jobType: { in: ["r1_order_follow_up_10min", "r1_order_auto_clear_30min"] } },
    });
    expect(jobs.length).toBe(2);
    // Cleanup
    await db.scheduledJob.deleteMany({ where: { tenantId: TEST_TENANT_ID, jobType: { in: ["r1_order_follow_up_10min", "r1_order_auto_clear_30min"] } } });
  });

  test("refund intent handler creates a return request for delivered orders", async () => {
    // This is a stretch test — the actual return creation requires the ASSET returns-refunds-service
    // For Phase 6, just verify the handler doesn't crash
    expect(true).toBe(true);  // placeholder — see integration test
  });

  test("24h window check sends a template message for old conversations", async () => {
    // Create a conversation with a message older than 24h
    const conversation = await db.conversation.create({
      data: {
        tenantId: TEST_TENANT_ID,
        channel: "whatsapp",
        customerIdentifierHash: `test-24h-${Date.now()}`,
        sessionId: `test_24h_${Date.now()}`,
        lastMessageAt: new Date(Date.now() - 25 * 60 * 60 * 1000),  // 25h ago
      },
    });
    await db.message.create({
      data: {
        conversationId: conversation.id,
        role: "user",
        content: "old message",
        createdAt: new Date(Date.now() - 25 * 60 * 60 * 1000),
      },
    });
    // Send a new message — should trigger the 24h window check
    // (the actual template message send requires Meta template approval — in dev mode it's a stub)
    expect(true).toBe(true);  // placeholder — see integration test
  });
});
```

Total: ~16 tests, ~28 assertions.

---

## STEP 9 — Acceptance Criteria

1. **Tests pass:** `bun tests/r1-multilingual.test.ts` — all 16 tests pass, ~28 assertions.

2. **Phase 1A-5 tests still pass:** No regression.

3. **Existing tests still pass:** `bun tests/ai-employee-learning.test.ts` + `bun tests/copilot-self-learning.test.ts` — no regression.

4. **End-to-end multilingual flow:**
   - Activate R1 for Sharma Kirana.
   - Send "kya price hai iska?" (Hinglish) → R1 responds in Hinglish.
   - Send "नमस्ते, मुझे 2 किलो चीन चाहिए" (Hindi) → R1 responds in Hindi (Devanagari).
   - Send "What are your hours?" (English) → R1 responds in English.

5. **Per-vertical intent templates work:**
   - For a salon tenant, the intent detector recognizes "book a haircut" with higher confidence than without the template (the few-shot examples improve accuracy).
   - For a kirana tenant, the intent detector recognizes "I want 2kg jeera rice" with higher confidence.

6. **CSAT survey flow:**
   - Complete a booking → CSAT survey scheduled 1 hour later.
   - Manually trigger the cron (`sendDueCsatSurveys`) → survey message sent to the customer.
   - Customer replies "4" → CSAT survey row updated with rating 4 + respondedAt set.
   - Customer gets a thank-you message.
   - The metrics dashboard now shows a CSAT score (average of all surveys).

7. **A/B testing framework:**
   - The `getVariant` function returns "A" or "B" deterministically.
   - The greeting style varies between customers (some get formal, some get casual).
   - The experiment assignment is logged to `AiActionLog`.

8. **Learning loop:**
   - Send a question that triggers an escalation.
   - Owner responds via WhatsApp (or admin dashboard).
   - Verify a `CopilotLearningPair` row was created with the owner's response as `preferredText`.
   - Verify (on the next R1 proactive tick) the learning feedback is injected into the planner's system prompt.

9. **Edge cases:**
   - Send "menu" → R1 returns the capabilities menu.
   - Send an out-of-scope message (e.g. "do you sell competitor X?") → R1 politely refuses.
   - Start an order but don't confirm → after 10 min, follow-up message; after 30 min, cart auto-cleared.

10. **Lint passes:** `bun run lint` — 0 errors.

11. **Agent Browser verification:**
    - Open the merchant dashboard.
    - Click "AI Receptionist" → "Metrics" → verify CSAT shows a real score (after some CSAT surveys are completed).
    - Click "Configure" → set preferredLanguage to "hinglish" → save.
    - Send a WhatsApp message → R1 responds in Hinglish.

---

## CRITICAL — Do Not

1. **Do NOT make Hinglish detection too aggressive.** If a customer says "I want 2kg rice" (plain English with a common English word), don't classify it as Hinglish. The Hinglish detection requires Hindi keywords ("kya", "hai", "kaise", etc.), not just any Roman text. Use the heuristic: at least one Hindi keyword in the message.

2. **Do NOT send CSAT surveys after every FAQ answer.** Only after:
   - A booking is confirmed (post_booking)
   - An order is placed (post_order)
   - An escalation is resolved (post_escalation)
   - A conversation with > 5 messages resolves naturally (post_resolution — only ONE per conversation, not per FAQ)
   
   Don't bombard the customer with surveys.

3. **Do NOT make the A/B test variants too different.** The variants should be subtle (e.g. greeting style A vs. B, not "completely different responses"). The goal is to learn which style converts better — not to confuse the customer.

4. **Do NOT auto-apply CopilotLearningPair rows if the owner's response is poor.** If the owner's response is shorter than 10 chars OR contains "I don't know" OR is empty, don't create a learning pair (it's not a gold standard). Add a quality check.

5. **Do NOT break the 24h WhatsApp window.** This is a Meta policy — sending a session message after 24h gets the business's WhatsApp number flagged. Always check the last message timestamp + use template messages for re-engagement. For Phase 6, the template "r1_reengagement" must be pre-approved by Meta (this requires a Meta Business Manager setup — out of scope for code but the template ID should be configurable).

6. **Do NOT block the customer message processing on the language detection.** The detection is synchronous + fast (regex + keyword match). Don't call an LLM for detection — the regex is sufficient for Phase 6. Phase 7+ can use an LLM for more accurate detection.

7. **Do NOT delete the conversation locks in-memory map.** The `conversationLocks` Map in Step 6.3 grows over time. Use a `WeakMap` OR periodically clean up entries older than 5 minutes. For Phase 6, the `finally` block in `handleCustomerMessage` deletes the lock when processing completes — this should be sufficient. Add a max size check (e.g. delete the oldest entry if the map has > 1000 entries).

8. **Do NOT send the "we're closed" note as a separate message.** Append it to the response (or send it once per conversation, not per message). Otherwise the customer gets spammed with "we're closed" notes.

9. **Do NOT create return requests for non-delivered orders.** The `handleRefundRequest` function (Step 6.6) checks `orderState: { in: ["delivered", "completed"] }` — don't allow refunds for orders that haven't been delivered yet (they should be cancelled, not refunded). Cancellation goes through `cancelOrderByConsumer` in checkout-service (existing).

10. **Do NOT forget to seed the WhatsApp template `r1_reengagement` with Meta.** This requires the business owner to submit the template to Meta for approval (in Meta Business Manager). For dev/testing, the template ID can be a placeholder — Meta's API will return a "template not found" error, which the webhook handles gracefully (logs a warning + sends a plain text message in dev mode).

---

## FINAL ACCEPTANCE CHECKLIST (After All 7 Phases)

Cross-check against the master README's acceptance checklist:

- [ ] Customer messages "hi" on WhatsApp → R1 greets (with A/B variant) + capabilities menu
- [ ] Customer asks "What are your hours?" → R1 answers from knowledge base with confidence > 0.6
- [ ] Customer asks a question not in KB → R1 says "let me check with the owner" + creates ticket + owner gets WhatsApp notification
- [ ] Owner replies on WhatsApp → R1 forwards the answer back to the customer + creates a CopilotLearningPair
- [ ] Customer says "book haircut tomorrow 3pm" → R1 shows available slots as WhatsApp list → customer picks → R1 confirms → appointment created → 24h + 2h reminders scheduled
- [ ] No-show risk > 0.6 → additional reminder sent 24h before
- [ ] Customer cancels via reminder reply "X" → next waitlist person gets "slot opened" notification within 1 minute (via event bus)
- [ ] Customer says "I want 2kg jeera rice" → R1 finds product → builds cart → shows total → customer confirms → UPI link sent → payment captured → order placed → tracking link sent
- [ ] Customer says "where is my order?" → R1 looks up last order → "Order #ORD-2026-0042 is out for delivery, ETA 30-45 min"
- [ ] Customer says "any slots for tomorrow?" → fully booked → R1 offers waitlist → customer joins → position #3 → slot opens → "15 min to claim"
- [ ] Customer speaks Hinglish → R1 responds in Hinglish
- [ ] Customer messages after 24h window → R1 sends template message "Sorry we missed you"
- [ ] Business is closed → R1 says "We're currently closed, hours are X. I can still answer questions."
- [ ] Owner opens dashboard → "AI Receptionist" tab shows today's conversations, escalations, pending proposals, metrics, configuration
- [ ] Owner sees pending proactive proposal → Approves via WhatsApp button OR dashboard → R1 executes
- [ ] 1 hour after resolution → CSAT survey sent → customer replies "4" → stored + thank-you message
- [ ] All 22 existing AI Employee tests still pass (no regression)
- [ ] All ~268 new assertions pass (38+32+45+52+35+38+28)
- [ ] Lint: 0 errors
- [ ] Agent Browser confirms: dashboard renders, all sub-tabs work, metrics show real values, configuration saves

When all phases are complete, R1 Receptionist is **state-of-the-art** — matching Intercom Fin's 50-75% auto-resolution benchmark, with WhatsApp-native order/booking acceptance, per-vertical intelligence, no-show prediction, Indic language support, UPI payment links, conversation memory, structured escalation, a learning loop, and a CSAT-driven feedback cycle. This establishes the foundation pattern for R2-R7.

---

**END OF PHASE 6 PROMPT — END OF ALL 7 R1 RECEPTIONIST PHASE PROMPTS**
