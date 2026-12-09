// ─── WhatsApp Flows — In-Chat Checkout (Phase 4) ─────────────────────────────
//
// WhatsApp Flows are interactive mini-apps inside WhatsApp. They let a
// kirana customer browse products, add to cart, enter delivery address, and
// pay — all without leaving WhatsApp. This is the "killer feature" for
// low-literacy kirana customers who already know WhatsApp.
//
// Architecture:
//   1. Chatbot detects "I want to order" → creates a Flow token + sends a
//      Flow message (interactive type: "flow")
//   2. Customer opens the Flow → sees screens (Product List → Cart → Address → Payment → Confirmation)
//   3. Each screen transition calls our data exchange endpoint:
//      POST /api/v1/whatsapp/flows/data-exchange
//   4. The endpoint processes each step, persists state in FlowSession, and
//      returns the next screen + data
//   5. On payment confirmation: the complete post-payment workflow runs
//      (invoice → WhatsApp confirmation → inventory deduction → push notification)
//
// In dev mode (no WhatsApp credentials), the Flow is simulated — the data
// exchange endpoint processes plain JSON without RSA encryption.
// In production, the endpoint decrypts the request (RSA-OAEP-SHA256 unwrap
// AES key → AES-decrypt payload) and encrypts the response back.

import { db } from "./db"
import crypto from "crypto"

// ─── Flow token management ──────────────────────────────────────────────────

export async function createFlowToken(
  tenantId: string,
  customerId?: string,
): Promise<{ token: string; sessionId: string }> {
  const token = `flow_${crypto.randomUUID()}_${Date.now()}`
  const session = await db.flowSession.create({
    data: {
      tenantId,
      customerId: customerId || null,
      flowToken: token,
      status: "active",
    },
  })
  return { token, sessionId: session.id }
}

export async function validateFlowToken(
  token: string,
): Promise<{ sessionId: string; tenantId: string; customerId: string | null } | null> {
  const session = await db.flowSession.findUnique({
    where: { flowToken: token },
    select: { id: true, tenantId: true, customerId: true, status: true },
  })
  if (!session || session.status !== "active") return null
  return {
    sessionId: session.id,
    tenantId: session.tenantId,
    customerId: session.customerId,
  }
}

// ─── Build a WhatsApp Flow message ──────────────────────────────────────────
//
// This is the interactive message that the chatbot sends to trigger the Flow.
// The customer taps "Start Checkout" → the Flow opens in WhatsApp.

export function buildFlowMessage(
  to: string,
  flowToken: string,
  flowId: string,
  title: string,
): any {
  const recipient = to.replace(/[^\d]/g, "")
  return {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to: recipient,
    type: "interactive",
    interactive: {
      type: "flow",
      header: {
        type: "text",
        text: title.slice(0, 60),
      },
      body: {
        text: "Tap below to browse products and place your order. 🛒",
      },
      footer: {
        text: "Powered by MindStack AI",
      },
      action: {
        name: "flow",
        parameters: {
          flow_token: flowToken,
          flow_id: flowId,
          flow_cta: "Start Checkout",
          flow_action: "navigate",
          flow_action_payload: {
            screen: "PRODUCT_LIST",
            data: {},
          },
        },
      },
    },
  }
}

// ─── RSA encryption (production) ────────────────────────────────────────────
//
// WhatsApp Flows use end-to-end encryption:
//   1. WhatsApp encrypts the request with our RSA public key (OAEP, SHA-256)
//   2. The request contains an AES key (encrypted with RSA) + the payload (encrypted with AES)
//   3. We decrypt the AES key with our RSA private key, then decrypt the payload with AES
//   4. We encrypt the response the same way back
//
// In dev mode, we skip encryption and process plain JSON.

export function decryptFlowPayload(
  encryptedPayload: string,
  privateKeyPem: string,
): any | null {
  try {
    // In dev mode (no private key), return the payload as-is (plain JSON)
    if (!privateKeyPem) {
      return JSON.parse(encryptedPayload)
    }

    // Production: RSA-OAEP-SHA256 decryption
    // The encrypted_payload contains:
      //   - encrypted_aes_key (base64)
    //   - encrypted_flow_data (base64)
    //   - initial_vector (base64)
    //
    // 1. Decrypt the AES key with RSA-OAEP-SHA256
    // 2. Decrypt the flow data with AES-256-GCM using the decrypted key + IV

    const payload = JSON.parse(encryptedPayload)
    const { encrypted_aes_key, encrypted_flow_data, initial_vector } = payload

    const privateKey = crypto.createPrivateKey(privateKeyPem)
    const aesKey = crypto.privateDecrypt(
      {
        key: privateKey,
        padding: crypto.constants.RSA_PKCS1_OAEP_PADDING,
        oaepHash: "sha256",
      },
      Buffer.from(encrypted_aes_key, "base64"),
    )

    const decipher = crypto.createDecipheriv(
      "aes-256-gcm",
      aesKey,
      Buffer.from(initial_vector, "base64"),
    )
    // The GCM auth tag is the last 16 bytes of the encrypted_flow_data
    const encryptedData = Buffer.from(encrypted_flow_data, "base64")
    const authTag = encryptedData.slice(-16)
    const ciphertext = encryptedData.slice(0, -16)

    decipher.setAuthTag(authTag)
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()])

    return JSON.parse(decrypted.toString("utf-8"))
  } catch (err) {
    console.error("[whatsapp-flows] Decryption failed:", err)
    return null
  }
}

export function encryptFlowPayload(
  payload: any,
  publicKeyPem: string,
): string | null {
  try {
    // In dev mode (no public key), return the payload as plain JSON
    if (!publicKeyPem) {
      return JSON.stringify(payload)
    }

    // Production: RSA-OAEP-SHA256 encryption
    // 1. Generate a random AES-256 key
    // 2. Encrypt the payload with AES-256-GCM
    // 3. Encrypt the AES key with RSA-OAEP-SHA256
    // 4. Return the encrypted AES key + encrypted data + IV

    const aesKey = crypto.randomBytes(32)
    const iv = crypto.randomBytes(12) // 96-bit IV for GCM

    const cipher = crypto.createCipheriv("aes-256-gcm", aesKey, iv)
    const data = Buffer.from(JSON.stringify(payload), "utf-8")
    const encrypted = Buffer.concat([cipher.update(data), cipher.final()])
    const authTag = cipher.getAuthTag()

    // Combine ciphertext + auth tag (as WhatsApp expects)
    const encryptedFlowData = Buffer.concat([encrypted, authTag])

    const publicKey = crypto.createPublicKey(publicKeyPem)
    const encryptedAesKey = crypto.publicEncrypt(
      {
        key: publicKey,
        padding: crypto.constants.RSA_PKCS1_OAEP_PADDING,
        oaepHash: "sha256",
      },
      aesKey,
    )

    return JSON.stringify({
      encrypted_aes_key: encryptedAesKey.toString("base64"),
      encrypted_flow_data: encryptedFlowData.toString("base64"),
      initial_vector: iv.toString("base64"),
    })
  } catch (err) {
    console.error("[whatsapp-flows] Encryption failed:", err)
    return null
  }
}

// ─── Flow screen definitions ────────────────────────────────────────────────
//
// These define the screens the customer sees in the WhatsApp Flow.
// In production, these are registered in WhatsApp Manager as a Flow JSON config.
// In dev mode, the data exchange endpoint returns mock screen data.

export const FLOW_SCREENS = {
  PRODUCT_LIST: "PRODUCT_LIST",
  CART: "CART",
  DELIVERY_ADDRESS: "DELIVERY_ADDRESS",
  PAYMENT: "PAYMENT",
  CONFIRMATION: "CONFIRMATION",
}

// ─── Flow ID (registered in WhatsApp Manager) ───────────────────────────────
// In production, this is the Flow ID from WhatsApp Manager.
// In dev mode, we use a mock ID.
export const KIRANA_CHECKOUT_FLOW_ID = process.env.WHATSAPP_FLOW_ID || "flow_dev_kirana_checkout"
