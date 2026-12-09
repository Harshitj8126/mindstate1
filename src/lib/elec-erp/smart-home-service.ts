// smart-home-service.ts — Smart home platform integration (Phase 3).
//
// Electronics ERP Phase 3.
//
// After selling a smart appliance (AC, TV, washing machine, refrigerator,
// speaker, light, etc.), the customer needs to register it on the
// manufacturer's smart-home platform (Samsung SmartThings, LG ThinQ, Apple
// HomeKit, Amazon Alexa, Google Home, Mi Home, etc.) to enable app-based
// remote control, voice commands and firmware updates.
//
// This service:
//   - Initiates a registration on a smart-home platform (creates
//     ElecSmartHomeRegistration, generates a platform deep-link activation
//     URL, and renders a QR PNG data URL pointing to that URL — the customer
//     scans the QR with the platform's mobile app to start setup).
//   - Polls / receives webhook confirmations from the platform when the
//     customer completes setup.
//   - Exposes per-platform setup instructions to the dashboard.
//   - Lists all registrations for a customer (by phone — the customer's
//     universal identifier across sales + service + smart-home).
//
// Mock behaviour:
//   - Platform activation URLs are deterministic deep links based on the
//     serialNumber (see PLATFORM_URL_PATTERNS below).
//   - QR code is generated server-side via the `qrcode` npm package and
//     stored as a `data:image/png;base64,...` data URL on the registration
//     record (platformQrCodeUrl field). The QR encodes the activation URL.
//   - checkRegistrationStatus: a registration that is still 'initiated' is
//     deterministically flipped to 'registered' (always — convenient for
//     testing the dashboard flow). Real platforms would call our webhook
//     instead.
//   - webhookHandler: trusts the payload (validates signature presence only)
//     and updates the registration status to 'registered' or 'activated'
//     based on the `event` field of the payload.

import { db } from "../db"
import QRCode from "qrcode"

// ─── Types ────────────────────────────────────────────────────────────────────

export type SmartHomePlatform =
  | "SamsungSmartThings"
  | "LGThinQ"
  | "AppleHomeKit"
  | "AmazonAlexa"
  | "GoogleHome"
  | "MiHome"
  | "Other"

export interface InitiateRegistrationInput {
  saleId?: string | null
  serialId?: string | null
  customerPhone: string
  customerName: string
  platform: string
  productId?: string | null
  serialNumber?: string | null
}

export interface PlatformConfig {
  platform: string
  activationUrlPattern: string
  instructions: string[]
}

export interface WebhookPayload {
  platform: string
  registrationId: string
  event: "registered" | "activated" | "failed" | string
  signature?: string
  platformRegistrationId?: string
}

// ─── Platform URL patterns (MOCK) ─────────────────────────────────────────────
// Each platform has its own deep-link format. Real platforms would expose
// OAuth + device pairing APIs; for the mock, we encode the serial number in
// a URL that the platform's mobile app handles via a custom scheme / universal
// link. The QR the customer scans wraps this URL.

const PLATFORM_URL_PATTERNS: Record<string, (serial: string) => string> = {
  SamsungSmartThings: (s) => `https://smartthings.samsung.com/activate?serial=${encodeURIComponent(s)}`,
  LGThinQ: (s) => `https://thinq.lg.com/activate?serial=${encodeURIComponent(s)}`,
  AppleHomeKit: (s) => `https://home.apple.com/setup?code=${encodeURIComponent(s)}`,
  AmazonAlexa: (s) => `https://alexa.amazon.com/spa/setup?serial=${encodeURIComponent(s)}`,
  GoogleHome: (s) => `https://home.google.com/setup?serial=${encodeURIComponent(s)}`,
  MiHome: (s) => `https://mi-home.app/setup?serial=${encodeURIComponent(s)}`,
  Other: (s) => `https://platform.example.com/setup?serial=${encodeURIComponent(s)}`,
}

const PLATFORM_INSTRUCTIONS: Record<string, string[]> = {
  SamsungSmartThings: [
    "1. Download SmartThings app from Play Store / App Store",
    "2. Tap + (Add device) on the home screen",
    "3. Scan this QR code with the in-app scanner",
    "4. Confirm device pairing on the app",
  ],
  LGThinQ: [
    "1. Download LG ThinQ app",
    "2. Sign in with LG account",
    "3. Tap + → Add a product",
    "4. Scan this QR code",
    "5. Wait for Wi-Fi pairing to complete",
  ],
  AppleHomeKit: [
    "1. Open the Home app on iPhone / iPad",
    "2. Tap + → Add Accessory",
    "3. Hold the camera over this QR code",
    "4. Confirm the 8-digit setup code shown on the device",
  ],
  AmazonAlexa: [
    "1. Open the Alexa app",
    "2. Tap Devices → + (Add)",
    "3. Select 'Smart Home' → 'Pair device'",
    "4. Scan this QR code",
  ],
  GoogleHome: [
    "1. Open the Google Home app",
    "2. Tap + → Set up device",
    "3. Select 'Works with Google' → scan QR",
    "4. Follow in-app prompts to link account",
  ],
  MiHome: [
    "1. Open Mi Home app",
    "2. Tap + → Add device",
    "3. Scan this QR code",
    "4. Connect device to Wi-Fi when prompted",
  ],
  Other: [
    "1. Download the platform's mobile app",
    "2. Sign in / create an account",
    "3. Tap 'Add device' or '+'",
    "4. Scan this QR code",
  ],
}

function buildActivationUrl(platform: string, serialNumber: string): string {
  const builder = PLATFORM_URL_PATTERNS[platform] || PLATFORM_URL_PATTERNS.Other
  return builder(serialNumber || "UNKNOWN-SERIAL")
}

// ─── initiateRegistration ─────────────────────────────────────────────────────
// Creates a registration record with status='initiated'. Generates a platform
// deep-link activation URL based on the serial number, renders a QR PNG data
// URL encoding that URL, and stores both on the registration.

export async function initiateRegistration(tenantId: string, input: InitiateRegistrationInput) {
  // If a serialId was provided but no serialNumber, look up the serial number
  // from the ElecSerial record so the customer doesn't have to type it.
  let serialNumber = input.serialNumber || null
  if (!serialNumber && input.serialId) {
    const serial = await db.elecSerial.findFirst({
      where: { id: input.serialId, tenantId },
      select: { serialNumber: true },
    })
    if (serial) serialNumber = serial.serialNumber
  }
  // If only a saleId was provided, look up the serial number + product from the sale.
  if (!serialNumber && input.saleId) {
    const sale = await db.elecSale.findUnique({
      where: { id: input.saleId },
      select: { serialNumber: true, productId: true, productName: true },
    })
    if (sale) {
      serialNumber = sale.serialNumber
      if (!input.productId) input.productId = sale.productId
    }
  }

  const effectiveSerial = serialNumber || "PENDING-SERIAL"
  const activationUrl = buildActivationUrl(input.platform, effectiveSerial)
  // Render QR PNG (data URL) encoding the activation URL.
  let qrDataUrl: string | null = null
  try {
    qrDataUrl = await QRCode.toDataURL(activationUrl, { width: 256 })
  } catch (err) {
    // QR rendering should not fail — but if it does, we still create the
    // registration with a null qr code so the dashboard can retry later.
    console.error("[smart-home] QR generation failed:", err)
    qrDataUrl = null
  }

  const registration = await db.elecSmartHomeRegistration.create({
    data: {
      tenantId,
      saleId: input.saleId || null,
      serialId: input.serialId || null,
      customerPhone: input.customerPhone,
      customerName: input.customerName,
      platform: input.platform,
      productId: input.productId || null,
      serialNumber: serialNumber,
      platformActivationUrl: activationUrl,
      platformQrCodeUrl: qrDataUrl,
      status: "initiated",
    },
  })

  return registration
}

// ─── checkRegistrationStatus ──────────────────────────────────────────────────
// MOCK: a registration in 'initiated' state is always flipped to 'registered'
// (deterministic, for dashboard testing convenience). Real platforms would
// call our webhook instead.

export async function checkRegistrationStatus(tenantId: string, registrationId: string) {
  const reg = await db.elecSmartHomeRegistration.findFirst({
    where: { id: registrationId, tenantId },
  })
  if (!reg) throw new Error("Smart-home registration not found")

  if (reg.status === "initiated") {
    // MOCK: always flip to 'registered'.
    const updated = await db.elecSmartHomeRegistration.update({
      where: { id: reg.id },
      data: {
        status: "registered",
        platformRegisteredAt: new Date(),
        platformRegistrationId: reg.platformRegistrationId || `MOCK-${reg.id.slice(-8).toUpperCase()}`,
      },
    })
    return updated
  }
  return reg
}

// ─── getPlatformConfig ────────────────────────────────────────────────────────
// Returns setup instructions + the URL pattern for a smart-home platform.
// Used by the dashboard to show step-by-step guidance before the customer
// scans the QR.

export function getPlatformConfig(platform: string): PlatformConfig {
  const pattern =
    PLATFORM_URL_PATTERNS[platform]?.("SERIAL") || PLATFORM_URL_PATTERNS.Other("SERIAL")
  return {
    platform,
    activationUrlPattern: pattern,
    instructions: PLATFORM_INSTRUCTIONS[platform] || PLATFORM_INSTRUCTIONS.Other,
  }
}

// ─── getCustomerRegistrations ────────────────────────────────────────────────
// Returns all smart-home registrations for a customer (by phone).

export async function getCustomerRegistrations(tenantId: string, customerPhone: string) {
  return db.elecSmartHomeRegistration.findMany({
    where: { tenantId, customerPhone },
    orderBy: { createdAt: "desc" },
  })
}

// ─── getRegistrationById ──────────────────────────────────────────────────────
// Lookup by id (used by the [id] route).

export async function getRegistrationById(tenantId: string, registrationId: string) {
  return db.elecSmartHomeRegistration.findFirst({
    where: { id: registrationId, tenantId },
  })
}

// ─── webhookHandler ──────────────────────────────────────────────────────────
// Called by the smart-home platform when the customer completes setup on
// their mobile app. PUBLIC endpoint (no auth) — the platform can't carry our
// JWT. We trust the payload here (mock); in production we'd verify the
// signature against the platform's shared secret.

export async function webhookHandler(
  _tenantId: string,
  platform: string,
  payload: WebhookPayload,
  signature?: string
) {
  // Find the registration by id + platform. We don't trust the tenantId in
  // the payload (a webhook from a platform wouldn't include it), but the
  // route passes _tenantId from a query string or platform-side config.
  const reg = await db.elecSmartHomeRegistration.findFirst({
    where: { id: payload.registrationId, platform },
  })
  if (!reg) throw new Error("Smart-home registration not found for webhook payload")

  // Mock signature verification: we only require that a signature is present.
  // (Real: HMAC-SHA256 of the payload body with the platform's webhook secret.)
  if (!signature && !payload.signature) {
    throw new Error("Missing webhook signature")
  }

  const newStatus =
    payload.event === "activated"
      ? "activated"
      : payload.event === "registered"
      ? "registered"
      : payload.event === "failed"
      ? "failed"
      : "registered"

  const updateData: Record<string, unknown> = {
    status: newStatus,
  }
  if (payload.platformRegistrationId) {
    updateData.platformRegistrationId = payload.platformRegistrationId
  }
  if (newStatus === "registered" || newStatus === "activated") {
    updateData.platformRegisteredAt = new Date()
  }

  const updated = await db.elecSmartHomeRegistration.update({
    where: { id: reg.id },
    data: updateData,
  })

  return updated
}
