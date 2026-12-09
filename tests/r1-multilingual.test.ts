// tests/r1-multilingual.test.ts
//
// R1 Receptionist — Phase 6 tests.
// Tests language detection, A/B testing, CSAT survey, vertical templates,
// and the learning loop (CopilotLearningPair creation in routeOwnerResponse).

import { db } from "../src/lib/db"
import { hashPassword } from "../src/lib/auth"
import { detectLanguage, getResponseLanguage, getLanguageSystemPromptSuffix } from "../src/lib/r1-receptionist/language-detector"
import { getVariant } from "../src/lib/r1-receptionist/ab-testing"
import { scheduleCsatSurvey, sendDueCsatSurveys, handleCsatResponse } from "../src/lib/r1-receptionist/csat-service"
import { createEscalation, routeOwnerResponse } from "../src/lib/r1-receptionist/escalation-service"
import { getVerticalConfig, getVerticalIntentExamples, getAllVerticals } from "../src/lib/r1-receptionist/vertical-configs"
import * as fs from "fs"

let passed = 0
let failed = 0
function assert(cond: boolean, label: string) {
  if (cond) { passed++; console.log(`  ✓ ${label}`) }
  else { failed++; console.error(`  ✗ ${label}`) }
}

async function seedTenant() {
  const tenant = await db.tenant.create({
    data: { name: `R1 6 Test ${Date.now()}`, businessType: "retail", planTier: "growth", status: "active", profileComplete: true, whatsappNumber: "919999900000" },
  })
  const user = await db.user.create({
    data: { tenantId: tenant.id, email: `r1-6-${Date.now()}@test.com`, name: "R1 6 Owner", role: "owner", hashedPassword: hashPassword("test") },
  })
  const chatbot = await db.chatbot.create({
    data: { tenantId: tenant.id, name: "R1 6 Chatbot", welcomeMsg: "Hi", fallbackMsg: "Sorry", language: "auto", isActive: true },
  })
  await db.aiEmployeeRoleConfig.upsert({
    where: { tenantId_roleId: { tenantId: tenant.id, roleId: "R1" } },
    update: { isActive: true },
    create: { tenantId: tenant.id, roleId: "R1", roleName: "Receptionist", isActive: true, autonomyTier: 1, monthlyFee: 999 },
  })
  return { tenant, user, chatbot }
}

async function cleanupTenant(tenantId: string, userId: string) {
  await db.copilotLearningPair.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.aiEscalationLog.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.aiActionLog.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.csatSurvey.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.scheduledJob.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.conversationState.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.message.deleteMany({ where: { conversation: { tenantId } } }).catch(() => {})
  await db.conversation.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.aiEmployeeRoleConfig.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.customer.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.chatbot.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.ticketEvent.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.ticket.deleteMany({ where: { tenantId } }).catch(() => {})
  if (userId) await db.user.delete({ where: { id: userId } }).catch(() => {})
  await db.tenant.delete({ where: { id: tenantId } }).catch(() => {})
}

function makeConvData(tenantId: string, chatbotId: string, phone: string) {
  const crypto = require("crypto") as typeof import("crypto")
  const hash = crypto.createHash("sha256").update(phone).digest("hex")
  return { tenantId, chatbotId, channel: "whatsapp", customerIdentifierHash: hash, sessionId: `test_6_${Date.now()}_${Math.random().toString(36).slice(2, 8)}` }
}

async function run() {
  console.log("\n=== R1 Phase 6 Tests — Multilingual + Polish ===\n")
  const { tenant, user, chatbot } = await seedTenant()
  console.log(`  tenant: ${tenant.id}`)

  try {
    // 1. detectLanguage detects Hindi from Devanagari
    console.log("1. detectLanguage detects Hindi from Devanagari...")
    {
      assert(detectLanguage("नमस्ते मुझे 2 किलो चीन चाहिए") === "hi", "Devanagari → Hindi")
    }
    console.log()

    // 2. detectLanguage detects Hinglish
    console.log("2. detectLanguage detects Hinglish...")
    {
      assert(detectLanguage("kya price hai iska?") === "hinglish", "'kya price hai' → hinglish")
      assert(detectLanguage("mera order kahan hai?") === "hinglish", "'mera order kahan hai' → hinglish")
      assert(detectLanguage("2kg chahiye jeera rice") === "hinglish", "'2kg chahiye' → hinglish")
    }
    console.log()

    // 3. detectLanguage defaults to English
    console.log("3. detectLanguage defaults to English...")
    {
      assert(detectLanguage("What are your hours?") === "en", "plain English → en")
      assert(detectLanguage("I want 2kg jeera rice") === "en", "English order → en")
    }
    console.log()

    // 4. detectLanguage detects Tamil
    console.log("4. detectLanguage detects Tamil...")
    {
      assert(detectLanguage("வணக்கம் எனக்கு 2 கிலோ அரிசி வேண்டும்") === "ta", "Tamil Unicode → ta")
    }
    console.log()

    // 5. getResponseLanguage respects tenant preferredLanguage
    console.log("5. getResponseLanguage respects tenant preferredLanguage...")
    {
      assert(getResponseLanguage("en", "hinglish") === "hinglish", "override to hinglish")
      assert(getResponseLanguage("hi", "en") === "en", "override to en")
      assert(getResponseLanguage("en", "auto") === "en", "auto → detected (en)")
      assert(getResponseLanguage("hi", null) === "hi", "null → detected (hi)")
      assert(getResponseLanguage("hi", undefined) === "hi", "undefined → detected (hi)")
    }
    console.log()

    // 6. getLanguageSystemPromptSuffix
    console.log("6. getLanguageSystemPromptSuffix...")
    {
      assert(getLanguageSystemPromptSuffix("hinglish").includes("Hinglish"), "hinglish suffix mentions Hinglish")
      assert(getLanguageSystemPromptSuffix("hi").includes("देवनागरी"), "hi suffix mentions Devanagari")
      assert(getLanguageSystemPromptSuffix("en").includes("English"), "en suffix mentions English")
    }
    console.log()

    // 7. getVariant is deterministic
    console.log("7. getVariant is deterministic...")
    {
      const v1 = getVariant({ tenantId: "t1", experimentName: "greeting_style", customerIdentifier: "c1" })
      const v2 = getVariant({ tenantId: "t1", experimentName: "greeting_style", customerIdentifier: "c1" })
      assert(v1 === v2, "same inputs → same variant")
      assert(v1 === "A" || v1 === "B", "variant is A or B")
    }
    console.log()

    // 8. getVariant distributes roughly 50/50
    console.log("8. getVariant distributes roughly 50/50...")
    {
      let aCount = 0, bCount = 0
      for (let i = 0; i < 100; i++) {
        const v = getVariant({ tenantId: "t1", experimentName: "test", customerIdentifier: `c${i}` })
        if (v === "A") aCount++; else bCount++
      }
      assert(Math.abs(aCount - bCount) < 30, `roughly 50/50 (A:${aCount} B:${bCount})`)
    }
    console.log()

    // 9. Vertical templates exist for all 10 verticals (already built in deep validation fix)
    console.log("9. Vertical templates exist for all 10+ verticals...")
    {
      const all = getAllVerticals()
      assert(all.length >= 12, `getAllVerticals returns >= 12 (got: ${all.length})`)
      assert(all.includes("retail"), "includes retail")
      assert(all.includes("restaurant"), "includes restaurant")
      assert(all.includes("medical_store"), "includes medical_store")
      assert(all.includes("salon"), "includes salon")
      assert(all.includes("electronics"), "includes electronics")
      assert(all.includes("coaching"), "includes coaching")
      assert(all.includes("real_estate"), "includes real_estate")
      assert(all.includes("auto_service"), "includes auto_service")
      assert(all.includes("travel"), "includes travel")
      assert(all.includes("agency"), "includes agency")
    }
    console.log()

    // 10. Each vertical template has intents with examples
    console.log("10. Each vertical template has intents with examples...")
    {
      for (const vt of ["retail", "restaurant", "medical_store", "salon", "electronics", "coaching", "real_estate", "auto_service", "travel", "agency"]) {
        const config = getVerticalConfig(vt)
        assert(config.intentTemplates.length > 0, `${vt} has intentTemplates`)
        for (const t of config.intentTemplates) {
          assert(t.examples.length > 0, `${vt}.${t.intent} has examples`)
        }
      }
    }
    console.log()

    // 11. getVerticalIntentExamples generates examples text
    console.log("11. getVerticalIntentExamples generates examples text...")
    {
      for (const vt of ["retail", "salon", "restaurant"]) {
        const examples = getVerticalIntentExamples(vt)
        assert(examples.length > 50, `${vt} examples text > 50 chars (got: ${examples.length})`)
        assert(examples.includes(":"), `${vt} examples contain intent labels`)
      }
    }
    console.log()

    // 12. scheduleCsatSurvey creates ScheduledJob + CsatSurvey row
    console.log("12. scheduleCsatSurvey creates ScheduledJob + CsatSurvey row...")
    {
      const conv = await db.conversation.create({
        data: makeConvData(tenant.id, chatbot.id, "+919999900801"),
      })
      await scheduleCsatSurvey({ tenantId: tenant.id, conversationId: conv.id, customerPhone: "+919999900801", surveyType: "post_booking" })
      const job = await db.scheduledJob.findFirst({ where: { tenantId: tenant.id, jobType: "r1_csat_survey" }, orderBy: { createdAt: "desc" } })
      assert(job !== null, "ScheduledJob row created")
      assert(job!.scheduledAt!.getTime() > Date.now() + 50 * 60 * 1000, "scheduled ~1h from now")
      const survey = await db.csatSurvey.findFirst({ where: { tenantId: tenant.id, conversationId: conv.id } })
      assert(survey !== null, "CsatSurvey row created")
      assert(survey!.rating === 0, "rating is 0 (not yet responded)")
      assert(survey!.surveyType === "post_booking", "surveyType is post_booking")
      // Cleanup
      await db.scheduledJob.deleteMany({ where: { tenantId: tenant.id, jobType: "r1_csat_survey" } })
      await db.csatSurvey.deleteMany({ where: { tenantId: tenant.id, conversationId: conv.id } })
      await db.conversation.delete({ where: { id: conv.id } })
    }
    console.log()

    // 13. handleCsatResponse records the rating + sends thank-you
    console.log("13. handleCsatResponse records the rating...")
    {
      const conv = await db.conversation.create({
        data: makeConvData(tenant.id, chatbot.id, "+919999900802"),
      })
      const survey = await db.csatSurvey.create({
        data: { tenantId: tenant.id, conversationId: conv.id, customerPhone: "+919999900802", rating: 0, surveyType: "post_booking", sentAt: new Date() },
      })
      const result = await handleCsatResponse({ tenantId: tenant.id, conversationId: conv.id, customerPhone: "+919999900802", rating: 4 })
      assert(result.handled === true, "handled is true")
      const updated = await db.csatSurvey.findUnique({ where: { id: survey.id } })
      assert(updated!.rating === 4, "rating updated to 4")
      assert(updated!.respondedAt !== null, "respondedAt is set")
      // Cleanup
      await db.csatSurvey.delete({ where: { id: survey.id } })
      await db.conversation.delete({ where: { id: conv.id } })
    }
    console.log()

    // 14. handleCsatResponse returns handled=false for invalid ratings
    console.log("14. handleCsatResponse returns handled=false for invalid ratings...")
    {
      const result = await handleCsatResponse({ tenantId: tenant.id, conversationId: "nonexistent", customerPhone: "+919999900803", rating: 6 })
      assert(result.handled === false, "handled=false for rating 6 (invalid)")
    }
    console.log()

    // 15. routeOwnerResponse creates a CopilotLearningPair (learning loop)
    console.log("15. routeOwnerResponse creates a CopilotLearningPair...")
    {
      const conv = await db.conversation.create({
        data: makeConvData(tenant.id, chatbot.id, "+919999900804"),
      })
      await createEscalation({ tenantId: tenant.id, conversationId: conv.id, customerPhone: "+919999900804", customerMessage: "What's your return policy?", aiConfidence: 0.3, triggerReason: "low_confidence" })
      const result = await routeOwnerResponse({ tenantId: tenant.id, ownerPhone: "+919999900000", ownerResponse: "7-day replacement for electronics items." })
      assert(result.routed === true, "routed is true")
      const learningPair = await db.copilotLearningPair.findFirst({ where: { tenantId: tenant.id, sessionId: conv.sessionId }, orderBy: { createdAt: "desc" } })
      assert(learningPair !== null, "CopilotLearningPair row created")
      assert(learningPair!.preferredText === "7-day replacement for electronics items.", "preferredText is the owner's response")
      assert(learningPair!.rejectedText !== null, "rejectedText is set (the customer's question or R1's last message)")
      assert(learningPair!.status === "pending", "status is pending (awaiting applyLearningPair)")
      // Cleanup
      await db.copilotLearningPair.deleteMany({ where: { tenantId: tenant.id, sessionId: conv.sessionId } })
      await db.aiEscalationLog.deleteMany({ where: { conversationId: conv.id } })
      await db.ticketEvent.deleteMany({ where: { tenantId: tenant.id } }).catch(() => {})
      await db.ticket.deleteMany({ where: { tenantId: tenant.id } }).catch(() => {})
      await db.conversation.delete({ where: { id: conv.id } })
    }
    console.log()

    // 16. routeOwnerResponse does NOT create learning pair for short responses
    console.log("16. routeOwnerResponse does NOT create learning pair for short responses...")
    {
      const conv = await db.conversation.create({
        data: makeConvData(tenant.id, chatbot.id, "+919999900805"),
      })
      await createEscalation({ tenantId: tenant.id, conversationId: conv.id, customerPhone: "+919999900805", customerMessage: "Question", aiConfidence: 0.3, triggerReason: "low_confidence" })
      await routeOwnerResponse({ tenantId: tenant.id, ownerPhone: "+919999900000", ownerResponse: "ok" }) // < 10 chars
      const learningPair = await db.copilotLearningPair.findFirst({ where: { tenantId: tenant.id, sessionId: conv.sessionId } })
      assert(learningPair === null, "No CopilotLearningPair for short response (< 10 chars)")
      // Cleanup
      await db.aiEscalationLog.deleteMany({ where: { conversationId: conv.id } })
      await db.ticketEvent.deleteMany({ where: { tenantId: tenant.id } }).catch(() => {})
      await db.ticket.deleteMany({ where: { tenantId: tenant.id } }).catch(() => {})
      await db.conversation.delete({ where: { id: conv.id } })
    }
    console.log()

    // 17. CSAT service file exists
    console.log("17. CSAT service file exists...")
    {
      assert(fs.existsSync("/home/z/my-project/src/lib/r1-receptionist/csat-service.ts"), "csat-service.ts exists")
    }
    console.log()

    // 18. Language detector file exists
    console.log("18. Language detector file exists...")
    {
      assert(fs.existsSync("/home/z/my-project/src/lib/r1-receptionist/language-detector.ts"), "language-detector.ts exists")
    }
    console.log()

    // 19. A/B testing file exists
    console.log("19. A/B testing file exists...")
    {
      assert(fs.existsSync("/home/z/my-project/src/lib/r1-receptionist/ab-testing.ts"), "ab-testing.ts exists")
    }
    console.log()

    // 20. Escalation-service contains CopilotLearningPair creation
    console.log("20. Escalation-service contains CopilotLearningPair creation...")
    {
      const code = fs.readFileSync("/home/z/my-project/src/lib/r1-receptionist/escalation-service.ts", "utf-8")
      assert(code.includes("copilotLearningPair"), "escalation-service code contains copilotLearningPair")
      assert(code.includes("preferredText"), "escalation-service code contains preferredText")
      assert(code.includes("I don't know"), "escalation-service code has quality check for 'I don't know'")
    }
    console.log()
  } finally {
    console.log("Cleaning up test tenant...")
    await cleanupTenant(tenant.id, user.id)
  }

  console.log(`\n=== R1 Phase 6 Tests summary: ${passed} passed, ${failed} failed ===`)
  if (failed > 0) process.exit(1)
}

run().catch((err) => { console.error("Test suite failed:", err); process.exit(1) })
