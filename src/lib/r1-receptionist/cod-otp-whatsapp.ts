// src/lib/r1-receptionist/cod-otp-whatsapp.ts
//
// R1 Receptionist — Phase 3: WhatsApp-Based COD OTP Service.
//
// The existing cod-otp-service.ts sends OTPs via SMS (MSG91). For R1, we
// send OTPs via WhatsApp (R1 is WhatsApp-native). We reuse the existing
// generateOtp + storeOtp + verifyOrderOtp from cod-otp-service.ts (which
// handle the OTP hashing + CodOtpVerification row creation + verification
// logic) — we just override the delivery channel (WhatsApp instead of SMS).
//
// Function signature adaptation:
//   - cod-otp-service.ts exports: generateOtp(), storeOtp(orderId, phone, otp),
//     verifyOrderOtp(orderId, otp) — NOT the { tenantId, customerPhone, ... }
//     shape the Phase 3 prompt assumed. We adapt.

import { sendMessage } from "@/lib/whatsapp-service"
import {
  generateOtp,
  storeOtp,
  verifyOrderOtp,
} from "@/lib/cod-otp-service"

/**
 * Send a 4-digit OTP via WhatsApp (not SMS) for COD order verification.
 * Reuses the existing generateOtp + storeOtp from cod-otp-service.ts (which
 * hashes the OTP + stores it in CodOtpVerification with a 5-min TTL).
 *
 * Returns { success, reference } where reference is the orderId (used to
 * look up the OTP for verification).
 */
export async function sendOtpViaWhatsApp(params: {
  tenantId: string
  customerPhone: string
  orderId: string
  orderNumber: string
  amount: number
}): Promise<{ success: boolean; reference?: string; error?: string }> {
  try {
    // 1. Generate a 4-digit OTP
    const otpCode = generateOtp()

    // 2. Store it (hashed, with TTL) — storeOtp(orderId, phone, otp)
    await storeOtp(params.orderId, params.customerPhone, otpCode)

    // 3. Send via WhatsApp (NOT SMS)
    await sendMessage(
      params.customerPhone,
      `🔐 Your OTP for Order #${params.orderNumber} (₹${params.amount.toFixed(2)}) is: ${otpCode}

Reply with this 4-digit code to confirm your Cash on Delivery order. Valid for 5 minutes.`,
    )

    // The reference is the orderId (used by verifyOrderOtp to look up the OTP)
    return { success: true, reference: params.orderId }
  } catch (e: any) {
    return { success: false, error: String(e?.message || e) }
  }
}

/**
 * Verify an OTP entered via WhatsApp reply.
 * Reuses the existing verifyOrderOtp from cod-otp-service.ts (which checks
 * the hash + TTL + increments attempts on failure).
 *
 * Returns { verified, error }.
 */
export async function verifyOtpFromWhatsAppReply(params: {
  tenantId: string
  customerPhone: string
  reference: string // the orderId (returned by sendOtpViaWhatsApp)
  otpCode: string
  orderId: string
}): Promise<{ verified: boolean; error?: string }> {
  try {
    // verifyOrderOtp(orderId, otp) — note: it doesn't take the phone, just
    // the orderId + otp. The CodOtpVerification row has the orderId as
    // @unique, so the lookup is by orderId.
    const result = await verifyOrderOtp(params.orderId, params.otpCode)
    return { verified: result.verified, error: result.reason }
  } catch (e: any) {
    return { verified: false, error: String(e?.message || e) }
  }
}
