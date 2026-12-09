# Coaching ERP — WhatsApp Templates to Pre-Approve on Meta Business Manager

These 5 WhatsApp template messages must be submitted for approval on the Meta Business Manager for the Coaching ERP tenant before the WhatsApp-native flows work in production. In dev mode (no `WHATSAPP_TOKEN` env var set), `whatsapp-service.sendTemplateMessage` returns `{ success: true, dev: true, messageId: "dev_tpl_..." }` — so the flows work end-to-end without actual WhatsApp dispatch.

For production, submit each template via the Meta Business Manager UI (https://business.facebook.com/wa/manage/message-templates/) with the category + language + parameter spec below. Approval typically takes 24-48 hours.

---

## 1. `coaching_fee_reminder` (Utility)

**Category:** UTILITY
**Language:** en_US (also submit hi_IN for Hindi)
**Body:**
```
Hi {1}, this is a reminder that {2}'s fee installment of ₹{3} is overdue (due date: {4}). Pay now: {5}

— BrightMinds Academy
```

**Parameters:**
| # | Name | Example |
|---|---|---|
| 1 | parentName | Rakesh Sharma |
| 2 | studentName | Aarav Sharma |
| 3 | amount | 12000 |
| 4 | dueDate | 12/10/2026 |
| 5 | razorpayLink | https://rzp.io/i/abc123 |

**Used by:** `src/lib/coaching-erp/whatsapp-flows.ts → sendFeeReminder(tenantId, feeId, stage)` where stage = "T-0" (due date), "T+3" (3 days overdue), "T+7" (7 days overdue + late fee levied).

---

## 2. `coaching_attendance_alert` (Utility)

**Category:** UTILITY
**Language:** en_US (also submit hi_IN)
**Body:**
```
Hi {1}, your child {2} was marked absent in {3} batch today ({4}). Please contact the office if there's a reason.

— BrightMinds Academy
```

**Parameters:**
| # | Name | Example |
|---|---|---|
| 1 | parentName | Rakesh Sharma |
| 2 | studentName | Aarav Sharma |
| 3 | batchName | JEE Morning Batch A |
| 4 | date | 12/10/2026 |

**Used by:** `src/lib/coaching-erp/whatsapp-flows.ts → sendAttendanceAlert(tenantId, attendanceId)`

---

## 3. `coaching_result_published` (Utility)

**Category:** UTILITY
**Language:** en_US (also submit hi_IN)
**Body:**
```
Hi {1}, {2}'s report card for {3} term is now available. Class rank: {4} of {5}. Download: {6}

— BrightMinds Academy
```

**Parameters:**
| # | Name | Example |
|---|---|---|
| 1 | parentName | Rakesh Sharma |
| 2 | studentName | Aarav Sharma |
| 3 | term | Q2 |
| 4 | classRank | 12 |
| 5 | batchSize | 45 |
| 6 | pdfUrl | https://academy.com/rc/abc.pdf |

**Used by:** `src/lib/coaching-erp/whatsapp-flows.ts → sendResultPublished(tenantId, reportCardId)` (Phase 2 stub; Phase 3 wires the actual report-card PDF URL)

---

## 4. `coaching_otp_login` (Authentication)

**Category:** AUTHENTICATION
**Language:** en_US
**Body:**
```
{1} is your BrightMinds Academy parent portal login code. It expires in 10 minutes. Do not share this code with anyone.
```

**Parameters:**
| # | Name | Example |
|---|---|---|
| 1 | otpCode | 123456 |

**Used by:** `src/lib/coaching-erp/parent-otp-service.ts → sendOtp(tenantId, parentPhone)` + `src/lib/coaching-erp/whatsapp-flows.ts → sendOtp(tenantId, parentPhone, otpCode)`

**Note:** Authentication templates have stricter rules on Meta — no marketing content, no promotional CTAs, only the OTP code in the body. The language code must match the user's preferred language; for India, submit both `en_US` and `hi_IN`.

---

## 5. `coaching_performance_insight` (Utility)

**Category:** UTILITY
**Language:** en_US (also submit hi_IN)
**Body:**
```
Hi {1}, here's {2}'s weekly performance update:

{3}

— BrightMinds Academy
```

**Parameters:**
| # | Name | Example |
|---|---|---|
| 1 | parentName | Rakesh Sharma |
| 2 | studentName | Aarav Sharma |
| 3 | narrative | Aarav scored 75% in Physics this week — strong in Mechanics, weak in Optics. Predicted next mock rank: 45. Recommended DPPs: DPP #12, DPP #15. |

**Used by:** `src/lib/coaching-erp/ai-analysis-service.ts → sendToParent(tenantId, analysisId)` (Phase 3 weekly narrative generation + dispatch)

---

## Approval Checklist

For each template:
- [ ] Submit on Meta Business Manager → WhatsApp Manager → Message Templates → Create Template
- [ ] Use the exact `templateName` (case-sensitive, underscores required)
- [ ] Use the exact `languageCode` (en_US + hi_IN)
- [ ] Use the exact body text (variables in `{1}`, `{2}` format — Meta converts these to `{{1}}`, `{{2}}` internally)
- [ ] Category: UTILITY for fee_reminder/attendance_alert/result_published/performance_insight; AUTHENTICATION for otp_login
- [ ] Wait 24-48h for Meta review (auto-approve for AUTHENTICATION, manual review for UTILITY)
- [ ] After approval, set `WHATSAPP_TOKEN` + `META_PHONE_NUMBER_ID` env vars in production
- [ ] Test end-to-end with a real parent phone number

## Fallback in Dev

If templates are not yet approved, `whatsapp-service.sendTemplateMessage` falls back to:
```typescript
if (WHATSAPP_DEV_MODE) {
  console.log(`[whatsapp][dev] Template '${templateName}' to ${recipient}: ${JSON.stringify(params)}`)
  return { success: true, dev: true, messageId: `dev_tpl_${Date.now()}_${Math.random()}`, recipient }
}
```

This means all Coaching ERP WhatsApp flows (fee reminders, attendance alerts, result published, parent OTP, performance insights) work end-to-end in dev — the only difference is no actual WhatsApp message is sent. The `AiActionProposal` rows are still created for audit.
