// src/lib/sms-service.ts
//
// Thin MSG91 SMS gateway wrapper with dev-mode console.log fallback.
//
// Production env (set in .env):
//   - MSG91_API_KEY        — authkey from MSG91 dashboard
//   - MSG91_SENDER_ID      — 6-char sender ID (default "MINDST")
//   - MSG91_ROUTE          — "4" = transactional (default)
//
// In dev (no MSG91_API_KEY), every sendSms() call prints to the server console
// so the checkout/COD OTP flows can be exercised end-to-end without an MSG91
// account. The dev path always returns ok:true so callers don't have to branch.
//
// All four helpers return { ok, mode, error? } — mode is "live" or "dev" so
// the caller (e.g. cod-otp-service) can log whether the OTP actually left the
// building or was just printed.

const MSG91_API_KEY = process.env.MSG91_API_KEY || ""
const MSG91_SENDER_ID = process.env.MSG91_SENDER_ID || "MINDST"
const MSG91_ROUTE = process.env.MSG91_ROUTE || "4"
const MSG91_FLOW_ID = process.env.MSG91_FLOW_ID || "" // optional — uses flow API if set

export interface SmsResult {
  ok: boolean
  mode: "live" | "dev"
  error?: string
  messageId?: string
}

export async function sendSms(phone: string, message: string): Promise<SmsResult> {
  if (!MSG91_API_KEY) {
    console.log(`[sms-service:dev] To ${phone}: ${message}`)
    return { ok: true, mode: "dev" }
  }
  try {
    const url = "https://api.msg91.com/api/v5/flow"
    const res = await fetch(url, {
      method: "POST",
      headers: {
        authkey: MSG91_API_KEY,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        sender: MSG91_SENDER_ID,
        route: MSG91_ROUTE,
        ...(MSG91_FLOW_ID ? { flow_id: MSG91_FLOW_ID } : {}),
        sms: [{ message, to: [phone] }],
      }),
    })
    if (!res.ok) {
      const text = await res.text()
      return { ok: false, mode: "live", error: `MSG91 ${res.status}: ${text}` }
    }
    const data: any = await res.json().catch(() => ({}))
    return { ok: true, mode: "live", messageId: data?.message_id || data?.request_id }
  } catch (e: any) {
    return { ok: false, mode: "live", error: e?.message || String(e) }
  }
}

export function sendOtpSms(phone: string, otp: string): Promise<SmsResult> {
  return sendSms(
    phone,
    `Your MindStack ASSET verification code is ${otp}. Valid for 5 minutes.`,
  )
}

export function sendOrderConfirmationSms(
  phone: string,
  orderNumber: string,
  amount: string,
): Promise<SmsResult> {
  return sendSms(
    phone,
    `Your order ${orderNumber} for ₹${amount} has been confirmed.`,
  )
}

export function sendDeliveryConfirmationSms(
  phone: string,
  orderNumber: string,
): Promise<SmsResult> {
  return sendSms(phone, `Your order ${orderNumber} has been delivered.`)
}
