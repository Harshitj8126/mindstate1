# R7 Personal Assistant — Phase 4 Implementation Prompt
## Voice Interface + Document Understanding

> **Source PRD:** `/home/z/my-project/backups/ADMIN-PANEL-20261012/AI-EMPLOYEE-R7-PERSONAL-ASSISTANT-PRD.md` — read sections 3.4 (Voice Interface), 3.10 (Document Understanding), 5.7 (WhatsApp Infrastructure) before starting.
> **Previous phases:** Phase 1A built the Conversation Manager. Phase 1B built the briefing. Phase 2 built query/command/insight handlers. Phase 3 built proactive detection + orchestration. The "voice_query" intent handler in Phase 1A is a stub. This phase replaces it with real voice I/O.
> **Estimated effort:** 2 weeks, ~1,000 LOC, ~40 test assertions.
> **Goal:** After this phase, the owner can send WhatsApp voice notes to R7 (in any of 12 Indian languages) and get text or voice responses. The owner can also send photos of bills, invoices, or receipts — R7 extracts the data via OCR/VLM and creates the appropriate records.

---

## MISSION

Indian small business owners are always on the move — driving to the wholesale market, talking to suppliers, managing staff. They can't always type. Voice notes are their primary communication mode on WhatsApp. This phase makes R7 voice-native: the owner sends a voice note, R7 transcribes it, processes it, and responds — via text or voice. This phase also adds document understanding: the owner sends a photo of a bill or receipt, R7 extracts the data via OCR/VLM.

---

## STEP 1 — Voice Input Handler (`src/lib/r7-assistant/voice-handler.ts`)

### 1.1 `handleVoiceInput(ctx: R7ConversationContext, params: R7HandleMessageParams, audioMediaId: string): Promise<R7HandlerResult>`

The flow when the owner sends a WhatsApp voice note:

1. **Download the audio** — use `whatsapp-media.ts:downloadMedia(mediaId)` to download the audio file from WhatsApp.
2. **Transcribe** — use the existing `transcribeAudio` function from `whatsapp-service.ts` (which uses the z-ai-web-dev-sdk ASR skill). This returns the transcribed text in the detected language.
3. **Detect language** — use `language-detector.ts:detectLanguage` (from R1's Phase 6) to detect the language from the transcription.
4. **Process as text** — set `params.message = transcribedText` + `params.mediaType = "text"` → call `handleOwnerMessage` (Phase 1A's conversation manager) which detects the intent + routes to the right handler.
5. **Respond** — the response is sent as text (default) or voice (if the owner's preference is voice — see Step 2).

### 1.2 Language detection

The `transcribeAudio` function returns text in the original language. The `detectLanguage` function (from R1) determines which language the transcription is in (Hindi, Hinglish, Tamil, Telugu, etc.). This is passed to the intent detector + the handler so R7 responds in the same language:

```typescript
const transcription = await transcribeAudio(audioMediaId, tenantId)
const language = detectLanguage(transcription)
const languageSuffix = getLanguageSystemPromptSuffix(language) // from R1's language-detector.ts

// Inject the language suffix into the intent detection + handler system prompts
// (same pattern as R1's Phase 6 fix — the language suffix tells the LLM to respond in the detected language)
```

### 1.3 Voice intent classification

The transcribed text is classified into one of the 12 R7 intents (from Phase 1A). The `voice_query` meta-intent is set BEFORE classification — the actual classification result is one of: briefing, query, command, insight, staff, etc. The `voice_query` meta-intent just tells the conversation manager "this was originally a voice note — consider TTS for the response."

```typescript
// In conversation-manager.ts:
case "voice_query":
  // The voice handler already transcribed + classified the intent
  // The actual intent is in intentResult.extractedEntities?.actualIntent
  const actualIntent = intentResult.extractedEntities?.actualIntent as R7Intent
  // Route to the actual intent handler (briefing, query, command, etc.)
  // + set a flag to respond via voice if the owner's preference is voice
  return routeToHandler(ctx, params, { intent: actualIntent, confidence: intentResult.confidence, ... })
```

---

## STEP 2 — Voice Output Handler (TTS)

### 2.1 `sendVoiceResponse(phone: string, text: string, tenantId: string): Promise<void>`

When R7 needs to respond via voice (the owner sent a voice note, or the owner's preference is voice):

1. **Synthesize speech** — use the z-ai-web-dev-sdk TTS skill to convert the text response to an audio file. The TTS skill supports 12 Indian languages.
2. **Upload to WhatsApp** — use `whatsapp-media.ts:uploadMedia` to upload the audio file to WhatsApp.
3. **Send as audio message** — use `whatsapp-service.ts` to send the audio message to the owner.

### 2.2 When to use voice vs text

| Scenario | Response mode | Why |
|---|---|---|
| Owner sent a voice note | Voice (if response <500 chars) + text (if >500) | Mirror the input mode for short responses; use text for long (tables, lists) |
| Owner sent text | Text (default) | Don't surprise the owner with voice if they typed |
| Daily briefing | Text (always) | The briefing is long + structured (emojis, tables) — voice is too long |
| Proactive alert | Text (always) | Alerts are short but need buttons (buttons are text-only in WhatsApp) |
| Owner's preference is "voice" | Voice for all responses | The owner can set this in the dashboard (Phase 6) or via WhatsApp: "respond via voice" |

### 2.3 TTS language

The TTS uses the same language as the response text. If the response is in Hindi, the TTS is in Hindi. If the response is in English, the TTS is in English. The language is detected from the response text using `detectLanguage`.

### 2.4 Cost management

TTS is more expensive than text. Limit voice responses to:
- Max 500 characters (short responses only)
- Max 10 voice responses per day per tenant (tracked via `AiActionLog`)
- If the limit is reached, fall back to text: "I've reached my voice response limit for today. Here's the text response."

---

## STEP 3 — Document Understanding Handler (`src/lib/r7-assistant/document-handler.ts`)

### 3.1 `handleDocumentInput(ctx: R7ConversationContext, params: R7HandleMessageParams, mediaType: "image" | "document", mediaId: string): Promise<R7HandlerResult>`

When the owner sends a photo (image) or a document (PDF):

1. **Download the media** — use `whatsapp-media.ts:downloadMedia(mediaId)`.
2. **Determine the document type** — based on `mediaType` (image vs document) + the owner's recent context (if the owner just said "scan this bill", it's a bill):
   - **Bill/invoice (supplier bill)** — use `ocr-service.ts:extractText` to extract text → parse line items → create a `PurchaseRecord` or `Bill` row.
   - **Receipt (expense receipt)** — use `ocr-service.ts:extractText` to extract amount, date, vendor → create an `Expense` row.
   - **GST notice/compliance document** — use `ai-vlm-service.ts` (VLM) to understand the document → extract key dates + requirements → create a `R7ComplianceTracker` entry (Phase 5).
   - **Product label/barcode** — use `kirana-bill-vision.ts` (existing — processes bill images via GLM-4V) to extract product names + prices → create `InventoryItem` updates.
   - **Unknown document** — use `ai-vlm-service.ts` to understand what it is → ask the owner "What would you like me to do with this document?"

### 3.2 Bill/invoice scanning flow

```
Owner sends a photo of a supplier bill via WhatsApp
  → R7: "I received a bill image. Scanning..."
  → R7 uses ocr-service.ts to extract text
  → R7 parses the text for:
    - Supplier name + address
    - Bill number + date
    - Line items (product name, quantity, unit price, line total)
    - Grand total
    - GST breakdown (if present)
  → R7: "I found a bill from {Supplier} dated {date}, total ₹{amount}. {N} items.
     Create a Purchase Record? [Yes] [Edit] [No]"
  → Owner taps "Yes" → R7 creates a PurchaseRecord (or Bill) via the Copilot's tool executor
  → R7: "✅ Purchase Record created. Bill #{number}, ₹{amount}. Added to your purchases."
```

### 3.3 Receipt scanning flow

```
Owner sends a photo of an expense receipt
  → R7: "I received a receipt. Scanning..."
  → R7 uses OCR to extract: amount, date, vendor name, category (heuristic)
  → R7: "Expense: ₹{amount} at {vendor} on {date}. Category: {category}.
     Create expense record? [Yes] [Change Category] [No]"
  → Owner taps "Yes" → R7 creates an Expense row via the Copilot's tool executor
  → R7: "✅ Expense recorded: ₹{amount} ({category})."
```

### 3.4 Document Q&A flow

```
Owner sends a PDF + "when does this contract expire?"
  → R7 uses ai-vlm-service.ts to understand the document
  → R7: "This contract with {party} expires on {date}. That's in {N} days. Want me to add a reminder?"
  → Owner taps "Yes" → R7 creates a R7ComplianceTracker entry (Phase 5)
```

### 3.5 Reuse existing infrastructure

| Existing service | Used for | File |
|---|---|---|
| `ocr-service.ts` | Text extraction from images | `src/lib/ocr-service.ts` |
| `ai-vlm-service.ts` | Vision-language understanding of documents | `src/lib/ai-vlm-service.ts` |
| `kirana-bill-vision.ts` | Bill image processing (GLM-4V) | `src/lib/kirana-bill-vision.ts` |
| `kirana-image-preprocessor.ts` | Image preprocessing before OCR | `src/lib/kirana-image-preprocessor.ts` |
| `document-extraction.ts` | Document text extraction (PDF, DOCX) | `src/lib/document-extraction.ts` |
| `whatsapp-media.ts` | Media download/upload | `src/lib/whatsapp-media.ts` |

---

## STEP 4 — Wire Voice + Document into Conversation Manager

In Phase 1A's `conversation-manager.ts`, the `handleOwnerMessage` function routes based on `mediaType`:

```typescript
// In handleOwnerMessage:
if (params.mediaType === "audio") {
  // Voice input → transcribe + process
  const { handleVoiceInput } = await import("./voice-handler")
  const mediaId = params.message // the media ID from the WhatsApp webhook
  return handleVoiceInput(ctx, params, mediaId)
}

if (params.mediaType === "image" || params.mediaType === "document") {
  // Document input → OCR/VLM + process
  const { handleDocumentInput } = await import("./document-handler")
  const mediaId = params.message
  return handleDocumentInput(ctx, params, params.mediaType, mediaId)
}

// Text input → existing flow (intent detection + routing)
// ...
```

---

## STEP 5 — Tests

Create `tests/r7-phase-4.test.ts`:

| # | Scenario | Assertions |
|---|---|---|
| 1 | handleVoiceInput transcribes audio + classifies intent | 3 (transcription called + intent detected + response sent) |
| 2 | handleVoiceInput detects Hindi from transcription | 2 (language="hi" + response in Hindi) |
| 3 | handleVoiceInput detects Hinglish from transcription | 2 (language="hinglish" + response in Hinglish) |
| 4 | handleVoiceInput routes "brief me" voice note to briefing handler | 2 (intent="briefing" + briefing generated) |
| 5 | handleVoiceInput routes "reorder 50 bags of rice" voice note to command handler | 2 (intent="command" + reorder flow started) |
| 6 | sendVoiceResponse synthesizes speech + sends as audio | 2 (TTS called + audio message sent) |
| 7 | sendVoiceResponse uses detected language for TTS | 2 (TTS language matches detected language) |
| 8 | Voice response limited to 500 chars (longer → text) | 2 (short response → voice + long response → text) |
| 9 | Voice response rate-limited to 10/day | 2 (first 10 → voice + 11th → text fallback) |
| 10 | handleDocumentInput for bill image → OCR → PurchaseRecord created | 3 (OCR called + bill parsed + PurchaseRecord created) |
| 11 | handleDocumentInput for receipt image → OCR → Expense created | 3 (OCR called + receipt parsed + Expense created) |
| 12 | handleDocumentInput for PDF → VLM → document Q&A answered | 2 (VLM called + response contains answer) |
| 13 | handleDocumentInput for unknown image → asks owner what to do | 2 (response + contains "What would you like me to do") |
| 14 | Bill scanning flow: owner taps "Yes" → PurchaseRecord confirmed | 2 (PurchaseRecord created + confirmation message) |
| 15 | Bill scanning flow: owner taps "Edit" → asks for corrections | 2 (flow step changed + response asks for input) |
| 16 | Receipt scanning flow: owner taps "Change Category" → category list | 2 (flow step changed + response shows categories) |
| 17 | Document Q&A: "when does this contract expire?" → VLM answers | 2 (response + contains date) |
| 18 | handleOwnerMessage routes audio mediaType to voice handler | 2 (handleVoiceInput called + not text handler) |
| 19 | handleOwnerMessage routes image mediaType to document handler | 2 (handleDocumentInput called + not text handler) |
| 20 | Voice + text mixed: owner sends voice, R7 responds with text (if >500 chars) | 2 (response is text + not voice) |

Total: ~40 assertions.

---

## CRITICAL — Do Not

1. **Do NOT send voice responses for long content.** Tables, lists, and multi-line responses should be text (WhatsApp voice messages max out at ~30 seconds of audio, which is ~100 words / ~500 chars). Use voice only for short summaries.
2. **Do NOT forget to detect the language from the transcription.** The ASR skill returns text in the original language. R7 must respond in the same language. Use `detectLanguage` from R1's `language-detector.ts`.
3. **Do NOT store raw audio files.** Download the audio, transcribe it, then discard the audio file. The transcription is stored in the ConversationState (for the conversation history). Don't store audio in the database (too large + privacy concern).
4. **Do NOT auto-create records from document scanning without owner confirmation.** The OCR/VLM extracts the data, but the owner must confirm before R7 creates a PurchaseRecord or Expense. The flow is: scan → show extracted data → owner confirms → create record.
5. **Do NOT exceed the TTS cost budget.** Voice synthesis is more expensive than text. Rate-limit to 10 voice responses per day per tenant. Track via `AiActionLog`.

---

## NEXT PHASE HANDOFF

Phase 5 (Learning + Compliance + Staff + Competitor) depends on:
- R7 Conversation Manager (Phase 1A) — learning tracks which items the owner acts on vs. ignores
- R7 Briefing (Phase 1B) — learning personalizes the briefing
- R7 Proactive Detection (Phase 3) — compliance deadlines are detected by the proactive detector

Phase 5 will:
1. Build the learning service (tracks approval rates, briefing personalization, active hours, preferred language)
2. Build the compliance tracker (GST, FSSAI, TDS, RERA, drug license, trade license)
3. Build the staff coordinator (shift reminders, leave requests, schedule broadcast)
4. Build the competitor price monitor (periodic web search for competitor prices)
5. Add the R7OwnerPreferences, R7ComplianceTracker, R7CompetitorPrice Prisma models

---

**END OF PHASE 4 PROMPT**
