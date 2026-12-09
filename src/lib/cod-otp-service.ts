// src/lib/cod-otp-service.ts
//
// COD (Cash-on-Delivery) OTP verification — Phase 1B.
//
// The flow:
//   1. checkout-service.handleCodCheckout() calls generateOtp() + storeOtp()
//      + sendOtpSms() — the consumer receives a 4-digit OTP via SMS.
//   2. The consumer submits the OTP via the mobile app; the API route calls
//      verifyOrderOtp(orderId, otp) which checks expiry + attempts, verifies
//      the SHA-256 hash, marks the OTP as used, and returns { verified, reason? }.
//
// We use SHA-256 (not bcrypt) for OTP hashing — OTPs are 4-digit so bcrypt's
// brute-force resistance doesn't help (10k possible values is brute-forceable
// in ms with any hash). The 5-minute expiry + max 3 attempts is the actual
// defence. SHA-256 keeps the verify path synchronous + avoids the bcrypt
// native-binding tax on serverless cold starts.
//
// The CodOtpVerification row is keyed by orderId (@unique) — there is at most
// one pending OTP per order. Re-sending replaces the previous OTP (upsert).

import { createHash, randomInt } from "crypto"
import { db } from "@/lib/db"
import { sendOtpSms as smsSendOtp } from "@/lib/sms-service"

const OTP_TTL_MS = 5 * 60 * 1000 // 5 minutes
const MAX_ATTEMPTS = 3

export function generateOtp(): string {
  // randomInt(0, 10000) is crypto-strong + includes 0 but excludes 10000,
  // padStart(4, "0") ensures we always return a 4-digit string ("0000"–"9999").
  return String(randomInt(0, 10000)).padStart(4, "0")
}

export function hashOtp(otp: string): string {
  return createHash("sha256").update(otp).digest("hex")
}

export function verifyOtp(otp: string, hash: string): boolean {
  if (!otp || !hash) return false
  try {
    return createHash("sha256").update(otp).digest("hex") === hash
  } catch {
    return false
  }
}

export async function storeOtp(orderId: string, phone: string, otp: string) {
  const expiresAt = new Date(Date.now() + OTP_TTL_MS)
  return db.codOtpVerification.upsert({
    where: { orderId },
    create: {
      orderId,
      phone,
      otpHash: hashOtp(otp),
      expiresAt,
      attempts: 0,
      maxAttempts: MAX_ATTEMPTS,
    },
    update: {
      phone,
      otpHash: hashOtp(otp),
      expiresAt,
      attempts: 0,
      verifiedAt: null,
    },
  })
}

export async function sendOtpSms(phone: string, otp: string) {
  return smsSendOtp(phone, otp)
}

export async function verifyOrderOtp(
  orderId: string,
  otp: string,
): Promise<{ verified: boolean; reason?: string }> {
  const record = await db.codOtpVerification.findUnique({ where: { orderId } })
  if (!record) return { verified: false, reason: "No OTP record for this order" }
  if (record.verifiedAt) return { verified: false, reason: "OTP already used" }
  if (record.expiresAt.getTime() < Date.now()) {
    return { verified: false, reason: "OTP expired" }
  }
  if (record.attempts >= record.maxAttempts) {
    return { verified: false, reason: "Max attempts reached" }
  }
  // Increment attempt count BEFORE verifying — so a wrong OTP burns an attempt.
  await db.codOtpVerification.update({
    where: { orderId },
    data: { attempts: { increment: 1 } },
  })
  if (!verifyOtp(otp, record.otpHash)) {
    return { verified: false, reason: "Invalid OTP" }
  }
  await db.codOtpVerification.update({
    where: { orderId },
    data: { verifiedAt: new Date() },
  })
  return { verified: true }
}
