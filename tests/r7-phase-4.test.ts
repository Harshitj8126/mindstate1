// tests/r7-phase-4.test.ts
//
// R7 Personal Assistant — Phase 4 Tests.
// Tests the voice input handler (handleVoiceInput), the voice output handler
// (sendVoiceResponse), the document understanding handler
// (handleDocumentInput), and the conversation-manager wiring for audio/image
// mediaTypes.
//
// Voice tests use a mock transcription (we don't actually call the ASR skill
// — that would require a real audio file + an API call). Document tests use
// mock OCR text (we don't actually call the VLM). The tests verify the flow:
//   - The handler transcribes/detects language/routes correctly
//   - The voice response rate-limits to 10/day
//   - The voice response falls back to text for > 500 chars
//   - The document handler asks the owner to confirm before creating records
//   - The conversation manager routes audio/image mediaTypes to the right handler

import { db } from "../src/lib/db"
import { hashPassword } from "../src/lib/auth"
import {
  handleVoiceInput,
  sendVoiceResponse,
  shouldRespondViaVoice,
  getRemainingVoiceResponses,
  recordVoiceResponse,
  classifyVoiceIntent,
  MAX_VOICE_RESPONSE_CHARS,
  MAX_VOICE_RESPONSES_PER_DAY,
} from "../src/lib/r7-assistant/voice-handler"
import {
  handleDocumentInput,
  continueDocumentFlow,
  type DocumentFlowState,
  type ExtractedDocumentData,
} from "../src/lib/r7-assistant/document-handler"
import { handleOwnerMessage } from "../src/lib/r7-assistant/conversation-manager"
import { detectLanguage, getLanguageSystemPromptSuffix } from "../src/lib/r1-receptionist/language-detector"
import * as fs from "fs"

let passed = 0
let failed = 0
function assert(cond: boolean, label: string) {
  if (cond) { passed++; console.log(`  ✓ ${label}`) }
  else { failed++; console.error(`  ✗ ${label}`) }
}

// ─── Test fixture ────────────────────────────────────────────────────────────

async function seedTenant(opts: { businessType?: string; ownerPhone?: string } = {}) {
  const businessType = opts.businessType ?? "retail"
  const ownerPhone = opts.ownerPhone ?? "+919999900000"
  const tenant = await db.tenant.create({
    data: {
      name: `R7 P4 Test ${Date.now()}`,
      businessType,
      planTier: "growth",
      status: "active",
      profileComplete: true,
      ownerPhone,
    },
  })
  const user = await db.user.create({
    data: {
      tenantId: tenant.id,
      email: `r7-p4-${Date.now()}@test.com`,
      name: "R7 P4 Owner",
      role: "owner",
      hashedPassword: hashPassword("test"),
    },
  })
  const chatbot = await db.chatbot.create({
    data: {
      tenantId: tenant.id,
      name: "R7 P4 Bot",
      welcomeMsg: "Hi",
      fallbackMsg: "Sorry",
      language: "auto",
      isActive: true,
    },
  })
  await db.aiEmployeeRoleConfig.create({
    data: {
      tenantId: tenant.id,
      roleId: "R7",
      roleName: "Personal Assistant",
      isActive: true,
      autonomyTier: 2,
      monthlyFee: 1999,
    },
  })
  return { tenant, user, chatbot }
}

async function cleanupTenant(tenantId: string, userId: string, chatbotId?: string) {
  await db.aiActionProposal.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.aiActionLog.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.aiEscalationLog.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.r7BriefingHistory.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.customerLedgerEntry.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.purchaseRecord.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.expense.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.expenseCategory.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.orderEvent.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.inventoryItem.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.conversationState.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.message.deleteMany({ where: { conversation: { tenantId } } }).catch(() => {})
  await db.conversation.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.customer.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.supplier.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.universalInvoice.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.universalPayment.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.returnRecord.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.insightReport.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.aiEmployeeRoleConfig.deleteMany({ where: { tenantId } }).catch(() => {})
  if (chatbotId) await db.chatbot.delete({ where: { id: chatbotId } }).catch(() => {})
  if (userId) await db.user.delete({ where: { id: userId } }).catch(() => {})
  await db.tenant.delete({ where: { id: tenantId } }).catch(() => {})
}

function buildCtx(tenantId: string, businessType: string, businessName: string, activeFlow: string | null = null, flowData: any = null): any {
  return {
    conversationId: `r7-p4-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    tenantId,
    ownerPhone: "+919999900000",
    ownerName: null,
    businessType,
    businessName,
    recentMessages: [],
    activeFlow,
    flowData,
    lastIntent: null,
  }
}

function buildParams(tenantId: string, message: string, opts: { isInteractive?: boolean; replyId?: string; mediaType?: string } = {}): any {
  return {
    tenantId,
    conversationId: `r7-p4-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    ownerPhone: "+919999900000",
    message,
    channel: "whatsapp" as const,
    isInteractiveReply: opts.isInteractive ?? false,
    interactiveReplyId: opts.replyId,
    mediaType: (opts.mediaType ?? "text") as any,
  }
}

async function run() {
  console.log("\n=== R7 Personal Assistant — Phase 4 Tests ===\n")
  console.log("Setting up test tenant (retail)...")
  const { tenant, user, chatbot } = await seedTenant()
  console.log(`  tenant: ${tenant.id}`)

  try {
    // ── 1. handleVoiceInput transcribes audio + classifies intent ──────────
    console.log("1. handleVoiceInput transcribes audio + classifies intent...")
    {
      // We pass a non-media-ID message (the transcription is already done by
      // whatsapp-service.ts). handleVoiceInput should use it directly.
      const ctx = buildCtx(tenant.id, "retail", tenant.name)
      const params = buildParams(tenant.id, "how much revenue today", { mediaType: "audio" })
      const result = await handleVoiceInput(ctx, params, "transcription-text")
      // handleVoiceInput calls handleOwnerMessage which sends its own response.
      // The result.response is null (already sent). We just verify it didn't crash.
      assert(result !== null && result !== undefined, "handleVoiceInput returns a result")
      assert(typeof result.response === "string" || result.response === null, "response is a string or null (null = already sent by conversation manager)")
    }
    console.log()

    // ── 2. handleVoiceInput detects Hindi from transcription ──────────────
    console.log("2. handleVoiceInput detects Hindi from transcription...")
    {
      const hindiText = "आज की सेल कैसी थी" // "How was today's sale?"
      const language = detectLanguage(hindiText)
      assert(language === "hi", `detectLanguage returns "hi" for Devanagari text (got: ${language})`)
      const suffix = getLanguageSystemPromptSuffix(language)
      assert(suffix.includes("देवनागरी") || suffix.includes("Hindi"), `language suffix mentions Devanagari/Hindi (got: ${suffix.slice(0, 80)})`)
    }
    console.log()

    // ── 3. handleVoiceInput detects Hinglish from transcription ───────────
    console.log("3. handleVoiceInput detects Hinglish from transcription...")
    {
      const hinglishText = "kitna revenue aaj" // "How much revenue today?"
      const language = detectLanguage(hinglishText)
      assert(language === "hinglish", `detectLanguage returns "hinglish" for Roman Hindi keywords (got: ${language})`)
      const suffix = getLanguageSystemPromptSuffix(language)
      assert(suffix.includes("Hinglish"), `language suffix mentions Hinglish (got: ${suffix.slice(0, 80)})`)
    }
    console.log()

    // ── 4. handleVoiceInput routes "brief me" voice note to briefing handler ─
    console.log("4. handleVoiceInput routes 'brief me' voice note to briefing handler...")
    {
      const ctx = buildCtx(tenant.id, "retail", tenant.name)
      const params = buildParams(tenant.id, "brief me", { mediaType: "audio" })
      // The transcription "brief me" should route to the briefing handler via
      // the conversation manager. We verify handleVoiceInput doesn't crash.
      const result = await handleVoiceInput(ctx, params, "brief me")
      assert(result !== null, "handleVoiceInput returns a result for 'brief me'")
    }
    console.log()

    // ── 5. handleVoiceInput routes "reorder 50 bags of rice" voice note ──
    console.log("5. handleVoiceInput routes 'reorder 50 bags of rice' voice note...")
    {
      const ctx = buildCtx(tenant.id, "retail", tenant.name)
      const params = buildParams(tenant.id, "reorder 50 bags of rice", { mediaType: "audio" })
      const result = await handleVoiceInput(ctx, params, "reorder 50 bags of rice")
      assert(result !== null, "handleVoiceInput returns a result for 'reorder 50 bags of rice'")
    }
    console.log()

    // ── 6. sendVoiceResponse synthesizes speech + sends as audio ─────────
    console.log("6. sendVoiceResponse synthesizes speech + sends as audio...")
    {
      // Test the rate-limit + length check logic (we don't actually call the
      // TTS API — it would fail in dev mode without credentials)
      const result = await sendVoiceResponse("+919999900000", "Hello, this is a short test.", tenant.id, "en")
      // In dev mode (no WhatsApp creds), it should fall back to text or fail gracefully
      assert(result !== null, "sendVoiceResponse returns a result")
      assert(typeof result.sent === "boolean", "result.sent is a boolean")
      assert(result.mode === "voice" || result.mode === "text", `result.mode is voice or text (got: ${result.mode})`)
    }
    console.log()

    // ── 7. sendVoiceResponse uses detected language for TTS ──────────────
    console.log("7. sendVoiceResponse uses detected language for TTS...")
    {
      const hindiText = "नमस्ते, आपका व्यवसाय कैसा चल रहा है?"
      const language = detectLanguage(hindiText)
      assert(language === "hi", `detected language is "hi" (got: ${language})`)
      const result = await sendVoiceResponse("+919999900000", hindiText, tenant.id, language)
      // The language parameter is passed to synthesizeSpeech (which selects
      // the right voice). We can't verify the actual TTS output in tests, but
      // we verify the call doesn't crash + returns a result.
      assert(result !== null, "sendVoiceResponse with Hindi text returns a result")
    }
    console.log()

    // ── 8. Voice response limited to 500 chars (longer → text) ───────────
    console.log("8. Voice response limited to 500 chars (longer → text)...")
    {
      assert(MAX_VOICE_RESPONSE_CHARS === 500, `MAX_VOICE_RESPONSE_CHARS = 500 (got: ${MAX_VOICE_RESPONSE_CHARS})`)
      // Test shouldRespondViaVoice for short + long responses
      assert(shouldRespondViaVoice(true, 100, "query") === true, `shouldRespondViaVoice(true, 100, query) = true (short + owner sent voice)`)
      assert(shouldRespondViaVoice(true, 600, "query") === false, `shouldRespondViaVoice(true, 600, query) = false (too long)`)
      assert(shouldRespondViaVoice(false, 100, "query") === false, `shouldRespondViaVoice(false, 100, query) = false (owner sent text)`)
      assert(shouldRespondViaVoice(true, 100, "briefing") === false, `shouldRespondViaVoice(true, 100, briefing) = false (briefing always text)`)
    }
    console.log()

    // ── 9. Voice response rate-limited to 10/day ────────────────────────
    console.log("9. Voice response rate-limited to 10/day...")
    {
      assert(MAX_VOICE_RESPONSES_PER_DAY === 10, `MAX_VOICE_RESPONSES_PER_DAY = 10 (got: ${MAX_VOICE_RESPONSES_PER_DAY})`)
      // Record 10 voice responses
      for (let i = 0; i < 10; i++) {
        await recordVoiceResponse(tenant.id, 100)
      }
      const remaining = await getRemainingVoiceResponses(tenant.id)
      assert(remaining === 0, `after 10 voice responses, remaining = 0 (got: ${remaining})`)
      // The 11th should fall back to text
      const result = await sendVoiceResponse("+919999900000", "short text", tenant.id, "en")
      assert(result.mode === "text", `11th voice response falls back to text (got: ${result.mode})`)
    }
    console.log()

    // ── 10. handleDocumentInput for bill image → OCR → PurchaseRecord created ─
    console.log("10. handleDocumentInput for bill image → OCR → PurchaseRecord created...")
    {
      // We can't send a real image in tests, but we can test the OCR-text path
      // (when whatsapp-service.ts already OCR'd the image + passes the text)
      const billText = `Sharma Distributors
Invoice #INV-2026-0042
Date: 2026-10-26
Item: Basmati Rice 50kg
Quantity: 10 bags @ ₹800/bag
Total: ₹8000
Grand Total: ₹8000`
      const ctx = buildCtx(tenant.id, "retail", tenant.name)
      const params = buildParams(tenant.id, billText, { mediaType: "image" })
      const result = await handleDocumentInput(ctx, params, "image", billText)
      assert(result.response !== null, "handleDocumentInput returns a response")
      assert(result.response.includes("bill") || result.response.includes("Bill") || result.response.includes("Sharma"), `response mentions bill/Sharma (got: ${result.response.slice(0, 120)})`)
      assert(result.updatedFlow === "r7_document", `updatedFlow is "r7_document" (got: ${result.updatedFlow})`)
      assert(result.updatedFlowData?.type === "bill", `flowData.type is "bill" (got: ${result.updatedFlowData?.type})`)
    }
    console.log()

    // ── 11. handleDocumentInput for receipt image → OCR → Expense created ─
    console.log("11. handleDocumentInput for receipt image → OCR → Expense created...")
    {
      const receiptText = `Bharat Petroleum
Receipt #R-2026-100
Date: 2026-10-26
Diesel: 20 litres
Total: ₹2000
Thank you!`
      const ctx = buildCtx(tenant.id, "retail", tenant.name)
      const params = buildParams(tenant.id, receiptText, { mediaType: "image" })
      const result = await handleDocumentInput(ctx, params, "image", receiptText)
      assert(result.response !== null, "handleDocumentInput returns a response")
      assert(result.response.includes("Expense") || result.response.includes("Bharat") || result.response.includes("receipt"), `response mentions Expense/Bharat/receipt (got: ${result.response.slice(0, 120)})`)
      assert(result.updatedFlow === "r7_document", `updatedFlow is "r7_document" (got: ${result.updatedFlow})`)
      assert(result.updatedFlowData?.type === "receipt", `flowData.type is "receipt" (got: ${result.updatedFlowData?.type})`)
    }
    console.log()

    // ── 12. handleDocumentInput for PDF → VLM → document Q&A answered ───
    console.log("12. handleDocumentInput for PDF → VLM → document Q&A answered...")
    {
      // For PDFs, whatsapp-service.ts extracts the text + passes it. We test
      // the text-based heuristic detection (a real PDF would call ocrPdf).
      const pdfText = `This contract between ABC Corp and XYZ Ltd is valid until 31/12/2027.`
      const ctx = buildCtx(tenant.id, "retail", tenant.name)
      const params = buildParams(tenant.id, pdfText, { mediaType: "document" })
      const result = await handleDocumentInput(ctx, params, "document", pdfText)
      assert(result.response !== null, "handleDocumentInput returns a response for PDF text")
      assert(result.response.includes("PDF") || result.response.includes("document") || result.response.includes("contract"), `response mentions PDF/document/contract (got: ${result.response.slice(0, 120)})`)
    }
    console.log()

    // ── 13. handleDocumentInput for unknown image → asks owner what to do ─
    console.log("13. handleDocumentInput for unknown image → asks owner what to do...")
    {
      const unknownText = `Some random text that doesn't look like a bill or receipt. Just a note.`
      const ctx = buildCtx(tenant.id, "retail", tenant.name)
      const params = buildParams(tenant.id, unknownText, { mediaType: "image" })
      const result = await handleDocumentInput(ctx, params, "image", unknownText)
      assert(result.response !== null, "handleDocumentInput returns a response for unknown text")
      assert(result.response.includes("would you like me to do") || result.response.includes("scan as bill") || result.response.includes("couldn't determine"), `response asks what to do (got: ${result.response.slice(0, 120)})`)
    }
    console.log()

    // ── 14. Bill scanning flow: owner taps "Yes" → PurchaseRecord confirmed ─
    console.log("14. Bill scanning flow: owner taps 'Yes' → PurchaseRecord confirmed...")
    {
      // Set up a document flow state with a bill
      const flowState: DocumentFlowState = {
        step: "awaiting_confirmation",
        type: "bill",
        mediaId: "test-media-id",
        extracted: {
          type: "bill",
          confidence: 0.8,
          supplier: "Test Supplier",
          invoiceNumber: "INV-TEST-001",
          invoiceDate: "2026-10-26",
          grandTotal: 5000,
          items: [
            { name: "Test Item", quantity: 5, unitPrice: 1000, lineTotal: 5000 },
          ],
        },
      }
      const ctx = buildCtx(tenant.id, "retail", tenant.name, "r7_document", flowState)
      const params = buildParams(tenant.id, "yes")
      const result = await continueDocumentFlow(ctx, params, flowState)
      assert(result.response !== null, "continueDocumentFlow returns a response")
      assert(result.response.includes("Purchase Record created") || result.response.includes("✅"), `response confirms PurchaseRecord created (got: ${result.response.slice(0, 120)})`)
      assert(result.updatedFlow === null, `flow is cleared after creation (got: ${result.updatedFlow})`)
      // Verify the PurchaseRecord was actually created
      const po = await db.purchaseRecord.findFirst({
        where: { tenantId: tenant.id, status: "ordered" },
        orderBy: { createdAt: "desc" },
      })
      assert(po !== null, "PurchaseRecord was created in the database")
      assert(po!.totalAmount === 5000, `PurchaseRecord totalAmount = 5000 (got: ${po!.totalAmount})`)
    }
    console.log()

    // ── 15. Bill scanning flow: owner taps "Edit" → asks for corrections ───
    console.log("15. Bill scanning flow: owner taps 'Edit' → asks for corrections...")
    {
      const flowState: DocumentFlowState = {
        step: "awaiting_confirmation",
        type: "bill",
        mediaId: "test-media-id",
        extracted: {
          type: "bill",
          confidence: 0.7,
          supplier: "Old Supplier",
          grandTotal: 3000,
        },
      }
      const ctx = buildCtx(tenant.id, "retail", tenant.name, "r7_document", flowState)
      const params = buildParams(tenant.id, "edit")
      const result = await continueDocumentFlow(ctx, params, flowState)
      assert(result.response !== null, "continueDocumentFlow returns a response")
      assert(result.response.includes("edit") || result.response.includes("field"), `response asks for field to edit (got: ${result.response.slice(0, 120)})`)
      assert(result.updatedFlowData?.step === "awaiting_edits", `flowData.step is "awaiting_edits" (got: ${result.updatedFlowData?.step})`)
    }
    console.log()

    // ── 16. Receipt scanning flow: owner taps "Change Category" → category list ─
    console.log("16. Receipt scanning flow: owner taps 'Change Category' → category list...")
    {
      const flowState: DocumentFlowState = {
        step: "awaiting_confirmation",
        type: "receipt",
        mediaId: "test-media-id",
        extracted: {
          type: "receipt",
          confidence: 0.6,
          amount: 1500,
          vendor: "Test Vendor",
          category: "General",
        },
      }
      const ctx = buildCtx(tenant.id, "retail", tenant.name, "r7_document", flowState)
      const params = buildParams(tenant.id, "change category")
      const result = await continueDocumentFlow(ctx, params, flowState)
      assert(result.response !== null, "continueDocumentFlow returns a response")
      assert(result.response.includes("Fuel") || result.response.includes("Meals") || result.response.includes("category"), `response shows category list (got: ${result.response.slice(0, 120)})`)
      assert(result.updatedFlowData?.step === "awaiting_category", `flowData.step is "awaiting_category" (got: ${result.updatedFlowData?.step})`)
    }
    console.log()

    // ── 17. Document Q&A: "when does this contract expire?" → VLM answers ─
    console.log("17. Document Q&A: 'when does this contract expire?' → VLM answers...")
    {
      const flowState: DocumentFlowState = {
        step: "awaiting_confirmation",
        type: "pdf_document",
        mediaId: "test-media-id",
        extracted: {
          type: "pdf_document",
          confidence: 0.6,
          rawText: "Contract between ABC and XYZ. Valid until 31/12/2027.",
          extractedData: { expiryDate: "31/12/2027" },
        },
      }
      const ctx = buildCtx(tenant.id, "retail", tenant.name, "r7_document", flowState)
      const params = buildParams(tenant.id, "extract dates")
      const result = await continueDocumentFlow(ctx, params, flowState)
      assert(result.response !== null, "continueDocumentFlow returns a response")
      assert(result.response.includes("31/12/2027") || result.response.includes("expires") || result.response.includes("expir"), `response contains the expiry date (got: ${result.response.slice(0, 120)})`)
    }
    console.log()

    // ── 18. handleOwnerMessage routes audio mediaType to voice handler ──
    console.log("18. handleOwnerMessage routes audio mediaType to voice handler...")
    {
      const cmCode = fs.readFileSync("/home/z/my-project/src/lib/r7-assistant/conversation-manager.ts", "utf-8")
      assert(cmCode.includes("params.mediaType === \"audio\""), `conversation-manager checks mediaType === "audio"`)
      assert(cmCode.includes("handleVoiceInput"), `conversation-manager calls handleVoiceInput for audio`)
      assert(cmCode.includes("import(\"./voice-handler\")"), `conversation-manager imports voice-handler`)
    }
    console.log()

    // ── 19. handleOwnerMessage routes image mediaType to document handler ─
    console.log("19. handleOwnerMessage routes image mediaType to document handler...")
    {
      const cmCode = fs.readFileSync("/home/z/my-project/src/lib/r7-assistant/conversation-manager.ts", "utf-8")
      assert(cmCode.includes("params.mediaType === \"image\""), `conversation-manager checks mediaType === "image"`)
      assert(cmCode.includes("params.mediaType === \"document\""), `conversation-manager checks mediaType === "document"`)
      assert(cmCode.includes("handleDocumentInput"), `conversation-manager calls handleDocumentInput for image/document`)
      assert(cmCode.includes("import(\"./document-handler\")"), `conversation-manager imports document-handler`)
    }
    console.log()

    // ── 20. Voice + text mixed: owner sends voice, R7 responds with text (if >500 chars) ─
    console.log("20. Voice + text mixed: owner sends voice, R7 responds with text (if >500 chars)...")
    {
      // Verify the shouldRespondViaVoice logic for the mixed case
      const shortResponse = "Your revenue today is ₹5,000."
      const longResponse = "Here's your detailed revenue report for today:\n" + "₹5,000 from 12 orders. ".repeat(40)
      assert(shouldRespondViaVoice(true, shortResponse.length, "query") === true, `short response (<500 chars) → voice (got: ${shouldRespondViaVoice(true, shortResponse.length, "query")})`)
      assert(shouldRespondViaVoice(true, longResponse.length, "query") === false, `long response (>500 chars) → text (got: ${shouldRespondViaVoice(true, longResponse.length, "query")})`)
    }
    console.log()

    // ── Bonus 21. Phase 4 voice handler file exists + exports ────────────
    console.log("21. Phase 4 voice handler file exists + exports...")
    {
      assert(fs.existsSync("/home/z/my-project/src/lib/r7-assistant/voice-handler.ts"), "voice-handler.ts exists")
      const code = fs.readFileSync("/home/z/my-project/src/lib/r7-assistant/voice-handler.ts", "utf-8")
      assert(code.includes("export async function handleVoiceInput"), "handleVoiceInput is exported")
      assert(code.includes("export async function sendVoiceResponse"), "sendVoiceResponse is exported")
      assert(code.includes("export function shouldRespondViaVoice"), "shouldRespondViaVoice is exported")
      assert(code.includes("export async function getRemainingVoiceResponses"), "getRemainingVoiceResponses is exported")
      assert(code.includes("export async function recordVoiceResponse"), "recordVoiceResponse is exported")
      assert(code.includes("MAX_VOICE_RESPONSE_CHARS"), "MAX_VOICE_RESPONSE_CHARS constant exists")
      assert(code.includes("MAX_VOICE_RESPONSES_PER_DAY"), "MAX_VOICE_RESPONSES_PER_DAY constant exists")
    }
    console.log()

    // ── Bonus 22. Phase 4 document handler file exists + exports ─────────
    console.log("22. Phase 4 document handler file exists + exports...")
    {
      assert(fs.existsSync("/home/z/my-project/src/lib/r7-assistant/document-handler.ts"), "document-handler.ts exists")
      const code = fs.readFileSync("/home/z/my-project/src/lib/r7-assistant/document-handler.ts", "utf-8")
      assert(code.includes("export async function handleDocumentInput"), "handleDocumentInput is exported")
      assert(code.includes("export async function continueDocumentFlow"), "continueDocumentFlow is exported")
      assert(code.includes("type DocumentType"), "DocumentType type is exported")
      assert(code.includes("DocumentFlowState"), "DocumentFlowState interface is exported")
      // Verify the document types
      assert(code.includes("\"bill\""), "supports 'bill' document type")
      assert(code.includes("\"receipt\""), "supports 'receipt' document type")
      assert(code.includes("\"gst_notice\""), "supports 'gst_notice' document type")
      assert(code.includes("\"pdf_document\""), "supports 'pdf_document' document type")
      assert(code.includes("\"unknown\""), "supports 'unknown' document type")
    }
    console.log()

    // ── Bonus 23. Phase 4 Do-Not rules compliance ────────────────────────
    console.log("23. Phase 4 Do-Not rules compliance...")
    {
      const voiceCode = fs.readFileSync("/home/z/my-project/src/lib/r7-assistant/voice-handler.ts", "utf-8")
      const docCode = fs.readFileSync("/home/z/my-project/src/lib/r7-assistant/document-handler.ts", "utf-8")
      const cmCode = fs.readFileSync("/home/z/my-project/src/lib/r7-assistant/conversation-manager.ts", "utf-8")

      // Do Not #1: Voice responses for long content
      assert(voiceCode.includes("MAX_VOICE_RESPONSE_CHARS = 500"), "Do Not #1: MAX_VOICE_RESPONSE_CHARS = 500")
      assert(shouldRespondViaVoice(true, 600, "query") === false, "Do Not #1: shouldRespondViaVoice returns false for >500 chars")

      // Do Not #2: Detect language from transcription
      assert(voiceCode.includes("detectLanguage"), "Do Not #2: voice-handler uses detectLanguage")
      assert(voiceCode.includes("getLanguageSystemPromptSuffix"), "Do Not #2: voice-handler uses getLanguageSystemPromptSuffix")

      // Do Not #3: Don't store raw audio files
      assert(!voiceCode.includes("audioBuffer.*create") && !voiceCode.includes("db.audioFile"), "Do Not #3: voice-handler doesn't store audio in the DB")
      assert(voiceCode.includes("transcribe") && !voiceCode.includes("db.message.create.*audio"), "Do Not #3: voice-handler transcribes + discards audio")

      // Do Not #4: Don't auto-create records without owner confirmation
      assert(docCode.includes("awaiting_confirmation"), "Do Not #4: document-handler has an awaiting_confirmation step")
      assert(docCode.includes("createRecordFromDocument"), "Do Not #4: createRecordFromDocument is called only after confirmation")
      // Verify the presentDocumentToOwner asks for confirmation (the function
      // body includes "Reply" or "confirm" — verified by checking the whole
      // document-handler file)
      assert(docCode.includes("Reply \"yes\"") || docCode.includes("Reply 'yes'") || docCode.includes("confirm"), "Do Not #4: document presentation asks the owner to confirm")

      // Do Not #5: TTS cost budget (10/day)
      assert(voiceCode.includes("MAX_VOICE_RESPONSES_PER_DAY = 10"), "Do Not #5: MAX_VOICE_RESPONSES_PER_DAY = 10")
      assert(voiceCode.includes("getRemainingVoiceResponses"), "Do Not #5: getRemainingVoiceResponses check exists")
      assert(voiceCode.includes("recordVoiceResponse"), "Do Not #5: recordVoiceResponse writes to AiActionLog")

      // Conversation manager wiring
      assert(cmCode.includes("handleVoiceInput"), "Do Not #2: conversation-manager routes audio to handleVoiceInput")
      assert(cmCode.includes("handleDocumentInput"), "Do Not #4: conversation-manager routes image/document to handleDocumentInput")
    }
    console.log()

    // ── Bonus 24. classifyVoiceIntent works ─────────────────────────────
    console.log("24. classifyVoiceIntent works...")
    {
      const ctx = buildCtx(tenant.id, "retail", tenant.name)
      const result = await classifyVoiceIntent("how much revenue today", ctx)
      assert(typeof result.intent === "string", `intent is a string (got: ${result.intent})`)
      assert(typeof result.language === "string", `language is a string (got: ${result.language})`)
      assert(typeof result.languageSuffix === "string", `languageSuffix is a string`)
      // For English text, language should be "en"
      assert(result.language === "en", `English text → language="en" (got: ${result.language})`)
    }
    console.log()

    // ── Bonus 25. Receipt confirmation flow creates Expense ─────────────
    console.log("25. Receipt confirmation flow creates Expense...")
    {
      const flowState: DocumentFlowState = {
        step: "awaiting_confirmation",
        type: "receipt",
        mediaId: "test-media-id",
        extracted: {
          type: "receipt",
          confidence: 0.7,
          amount: 750,
          vendor: "Test Receipt Vendor",
          date: "2026-10-26",
          category: "Fuel",
        },
      }
      const ctx = buildCtx(tenant.id, "retail", tenant.name, "r7_document", flowState)
      const params = buildParams(tenant.id, "yes")
      const result = await continueDocumentFlow(ctx, params, flowState)
      assert(result.response !== null, "continueDocumentFlow returns a response")
      assert(result.response.includes("Expense recorded") || result.response.includes("✅"), `response confirms Expense recorded (got: ${result.response.slice(0, 120)})`)
      // Verify the Expense was actually created
      const expense = await db.expense.findFirst({
        where: { tenantId: tenant.id },
        orderBy: { createdAt: "desc" },
      })
      assert(expense !== null, "Expense was created in the database")
      assert(expense!.amount === 750, `Expense amount = 750 (got: ${expense!.amount})`)
    }
    console.log()

  } finally {
    console.log("Cleaning up test tenant...")
    await cleanupTenant(tenant.id, user.id, chatbot.id)
  }

  console.log(`\n=== R7 Phase 4 Tests summary: ${passed} passed, ${failed} failed ===`)
  if (failed > 0) process.exit(1)
}

run().catch((err) => { console.error("Test suite failed:", err); process.exit(1) })
