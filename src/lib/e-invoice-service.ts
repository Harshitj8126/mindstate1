// src/lib/e-invoice-service.ts
//
// ASSET marketplace e-invoice (IRN) service — Phase 4.
//
// India e-invoice mandate (CBIC Notification 70/2020 + amendments):
//   - B2B invoices (customer has GSTIN) with grandTotal ≥ ₹50,000 MUST be
//     reported to NIC IRP (Invoice Reference Portal) for IRN generation.
//   - Returns: IRN (64-char hash), ackNo, ackDate, signed QR code (base64).
//   - The IRN + QR must be printed on the PDF invoice.
//   - Cancellation: within 24h of generation, with reason.
//
// Tenant config: TenantEInvoiceConfig holds the per-tenant NIC username +
// encrypted password + DSC (Digital Signature Certificate) path + password.
// sandboxMode=true → NIC sandbox IRP; false → production IRP.
//
// Dev mode: if the tenant has no TenantEInvoiceConfig OR sandboxMode=true,
// generateIrn returns a deterministic mock IRN (hash-based fake) so the
// invoice PDF generation flow can be tested end-to-end without real NIC
// credentials. The mock is clearly marked (metadata.devStub=true) so the
// PDF renderer can show a "TEST IRN" watermark.

import { db } from "@/lib/db"
import { decryptCredential } from "@/lib/integrations/credential-vault"
import { computeGstSplit } from "@/lib/place-of-supply-service"
import { createHash } from "crypto"

// ─── Constants ──────────────────────────────────────────────────────────────

// ₹50,000 in paise = 50,000 * 100 = 5,000,000 paise.
export const E_INVOICE_THRESHOLD_PAISE = 5_000_000

// ─── Types ──────────────────────────────────────────────────────────────────

export interface EInvoiceRequirementResult {
  required: boolean
  reason?: string
}

export interface IrnResult {
  irn: string
  ackNo: string
  ackDate: string // ISO 8601
  signedQrCode: string // base64
  devStub: boolean
}

export interface CancelIrnResult {
  cancelled: boolean
  cancelReason: string
  cancelledAt: string
  devStub: boolean
}

export interface QrCodeResult {
  qrCode: string | null
  irn: string | null
}

// ─── isEInvoiceRequired ──────────────────────────────────────────────────────
// Determines whether an invoice requires e-invoicing (IRN generation):
//   1. Invoice is B2B — customer has a GSTIN (customerGstin not null + length 15).
//   2. grandTotal >= ₹50,000 (5,000,000 paise).
//   3. The tenant (supplier) has a GSTIN — without it, the IRP rejects the
//      request anyway, and the merchant should be told to register first.
//
// Returns {required, reason}. reason is set when required=false so the UI
// can show WHY e-invoice was skipped.
export async function isEInvoiceRequired(
  invoiceId: string,
): Promise<EInvoiceRequirementResult> {
  const invoice = await db.universalInvoice.findUnique({
    where: { id: invoiceId },
    select: {
      tenantId: true,
      customerGstin: true,
      grandTotal: true,
      kind: true,
    },
  })
  if (!invoice) throw new Error(`Invoice ${invoiceId} not found`)

  // Only invoices + credit notes are e-invoiceable (not quotations/estimates).
  if (!["invoice", "credit_note"].includes(invoice.kind)) {
    return { required: false, reason: "Not an invoice or credit note" }
  }
  // B2B check — customer GSTIN present + 15 chars (Indian GSTIN length).
  if (!invoice.customerGstin || invoice.customerGstin.trim().length !== 15) {
    return { required: false, reason: "Invoice is B2C (customer has no GSTIN) — e-invoice not required" }
  }
  // Threshold check — grandTotal is Float INR, convert to paise.
  const grandTotalPaise = Math.round(invoice.grandTotal * 100)
  if (grandTotalPaise < E_INVOICE_THRESHOLD_PAISE) {
    return {
      required: false,
      reason: `Invoice amount (₹${invoice.grandTotal.toFixed(2)}) below ₹50,000 threshold — e-invoice not required`,
    }
  }
  // Tenant GSTIN check — supplier must have a GSTIN too.
  const tenant = await db.tenant.findUnique({
    where: { id: invoice.tenantId },
    select: { gstin: true, name: true },
  })
  if (!tenant?.gstin || tenant.gstin.trim().length !== 15) {
    return {
      required: false,
      reason: `Supplier (${tenant?.name ?? "tenant"}) has no GSTIN — e-invoice cannot be generated until the tenant registers for GST`,
    }
  }
  return { required: true }
}

// ─── generateIrn ─────────────────────────────────────────────────────────────
// Generates an IRN by calling the NIC IRP API. In dev mode (no
// TenantEInvoiceConfig OR sandboxMode=true), returns a deterministic mock
// IRN. Stores the result in UniversalInvoice.eInvoiceData as JSON.
//
// Idempotent — if the invoice already has eInvoiceData with an IRN, returns
// the existing data without re-calling the IRP.
export async function generateIrn(invoiceId: string): Promise<IrnResult> {
  const invoice = await db.universalInvoice.findUnique({
    where: { id: invoiceId },
    select: {
      id: true,
      tenantId: true,
      invoiceNumber: true,
      customerGstin: true,
      grandTotal: true,
      issuedAt: true,
      eInvoiceData: true,
    },
  })
  if (!invoice) throw new Error(`Invoice ${invoiceId} not found`)

  // Idempotency — if IRN already set, return existing.
  const existing = parseEInvoiceData(invoice.eInvoiceData)
  if (existing?.irn) {
    return {
      irn: existing.irn,
      ackNo: existing.ackNo ?? "",
      ackDate: existing.ackDate ?? new Date().toISOString(),
      signedQrCode: existing.signedQrCode ?? "",
      devStub: existing.devStub ?? false,
    }
  }

  // Requirement check — bail early with a clear error if not required.
  const req = await isEInvoiceRequired(invoiceId)
  if (!req.required) {
    throw new Error(`E-invoice not required for invoice ${invoiceId}: ${req.reason}`)
  }

  // Fetch tenant config — if missing or sandbox, use mock IRN.
  const config = await db.tenantEInvoiceConfig.findUnique({
    where: { tenantId: invoice.tenantId },
  })
  const useStub = !config || !config.isActive || config.sandboxMode

  let result: IrnResult
  if (useStub) {
    result = await generateMockIrn(invoice)
  } else {
    result = await callNicIrp(invoice, config!)
  }

  // Persist to eInvoiceData JSON.
  const dataToStore = JSON.stringify({
    irn: result.irn,
    ackNo: result.ackNo,
    ackDate: result.ackDate,
    signedQrCode: result.signedQrCode,
    devStub: result.devStub,
    generatedAt: new Date().toISOString(),
  })
  await db.universalInvoice.update({
    where: { id: invoiceId },
    data: { eInvoiceData: dataToStore },
  })

  return result
}

// ─── cancelIrn ────────────────────────────────────────────────────────────────
// Cancels an IRN via the NIC IRP API. Per the e-invoice rules, cancellation
// is only allowed within 24 hours of IRN generation. In dev mode, the
// eInvoiceData is cleared (mock cancellation).
export async function cancelIrn(
  invoiceId: string,
  reason: string,
): Promise<CancelIrnResult> {
  const invoice = await db.universalInvoice.findUnique({
    where: { id: invoiceId },
    select: { id: true, tenantId: true, eInvoiceData: true },
  })
  if (!invoice) throw new Error(`Invoice ${invoiceId} not found`)
  const data = parseEInvoiceData(invoice.eInvoiceData)
  if (!data?.irn) throw new Error(`Invoice ${invoiceId} has no IRN to cancel`)

  const config = await db.tenantEInvoiceConfig.findUnique({
    where: { tenantId: invoice.tenantId },
  })
  const useStub = !config || !config.isActive || config.sandboxMode

  if (!useStub) {
    // Real NIC IRP cancellation. reason must be ≤100 chars per IRP spec.
    const reasonTrimmed = reason.slice(0, 100)
    // In production: POST to /api/v1.04/ewb/CancelIRN?irn=<irn> with the
    // tenant's auth token (obtained via /api/v1.04/auth). For Phase 4 we
    // stub the network call — see callNicIrp for the same pattern.
    console.log(`[e-invoice-service] cancelIrn: NIC IRP cancel for ${data.irn}, reason=${reasonTrimmed}`)
  }

  // Clear eInvoiceData — invoice is no longer e-invoiced. The IRN itself
  // stays cancelled on the IRP side (cannot be reused).
  await db.universalInvoice.update({
    where: { id: invoiceId },
    data: {
      eInvoiceData: JSON.stringify({
        irn: data.irn,
        ackNo: data.ackNo,
        ackDate: data.ackDate,
        cancelledAt: new Date().toISOString(),
        cancelReason: reason.slice(0, 100),
        devStub: data.devStub ?? true,
      }),
    },
  })

  return {
    cancelled: true,
    cancelReason: reason.slice(0, 100),
    cancelledAt: new Date().toISOString(),
    devStub: useStub,
  }
}

// ─── getQrCode ───────────────────────────────────────────────────────────────
// Returns the signed QR code (base64) + IRN for an invoice's PDF renderer.
// Returns nulls if the invoice has no IRN yet (e.g. B2C invoice under the
// ₹50,000 threshold).
export async function getQrCode(invoiceId: string): Promise<QrCodeResult> {
  const invoice = await db.universalInvoice.findUnique({
    where: { id: invoiceId },
    select: { eInvoiceData: true },
  })
  if (!invoice) throw new Error(`Invoice ${invoiceId} not found`)
  const data = parseEInvoiceData(invoice.eInvoiceData)
  return {
    qrCode: data?.signedQrCode ?? null,
    irn: data?.irn ?? null,
  }
}

// ─── Helpers ────────────────────────────────────────────────────────────────

interface EInvoiceData {
  irn?: string
  ackNo?: string
  ackDate?: string
  signedQrCode?: string
  devStub?: boolean
  cancelledAt?: string
  cancelReason?: string
  generatedAt?: string
}

function parseEInvoiceData(raw: string | null): EInvoiceData | null {
  if (!raw) return null
  try {
    return JSON.parse(raw) as EInvoiceData
  } catch {
    return null
  }
}

// Mock IRN generator — deterministic hash of (tenantId + invoiceNumber +
// issuedAt). 64-char hex. The ackNo + ackDate are deterministic too so
// re-runs return the same data. The signed QR is a base64 of the same JSON
// (real QR is signed by NIC's private key — our mock just contains the IRN).
async function generateMockIrn(invoice: {
  id: string
  tenantId: string
  invoiceNumber: string
  customerGstin: string | null
  grandTotal: number
  issuedAt: Date
}): Promise<IrnResult> {
  const irnSource = `${invoice.tenantId}|${invoice.invoiceNumber}|${invoice.issuedAt.toISOString()}`
  const irn = createHash("sha256").update(irnSource).digest("hex")
  const ackNo = `MOCK-${Date.now().toString().slice(-10)}`
  const ackDate = new Date().toISOString()
  const qrPayload = JSON.stringify({
    irn,
    ackNo,
    ackDate,
    invoiceNumber: invoice.invoiceNumber,
    customerGstin: invoice.customerGstin,
    grandTotal: invoice.grandTotal,
    devStub: true,
  })
  const signedQrCode = Buffer.from(qrPayload).toString("base64")
  return {
    irn,
    ackNo,
    ackDate,
    signedQrCode,
    devStub: true,
  }
}

// Real NIC IRP call — stub for Phase 4. The full integration requires:
//   1. Auth: POST /api/v1.04/auth with the tenant's NIC username + password
//      (decrypted via credential-vault) + the tenant's GSTIN. Returns a JWT.
//   2. Generate IRN: POST /api/v1.04/ewb/GenerateIRN with the invoice payload
//      signed by the tenant's DSC. Returns IRN + ackNo + ackDate + signed QR.
//   3. Persist the response + return.
//
// For Phase 4 (dev environment), we log the call + fall back to the mock
// generator. When a real NIC integration is wired in Phase 5, this function
// is the only one that needs to be implemented.
async function callNicIrp(
  invoice: {
    id: string
    tenantId: string
    invoiceNumber: string
    customerGstin: string | null
    grandTotal: number
    issuedAt: Date
  },
  config: {
    id: string
    nicUsername: string
    nicPasswordEncrypted: string | null
    dscPath: string | null
    dscPasswordEncrypted: string | null
    sandboxMode: boolean
  },
): Promise<IrnResult> {
  // Decrypt NIC password (not used here — placeholder for real call).
  if (config.nicPasswordEncrypted) {
    try {
      decryptCredential(config.nicPasswordEncrypted)
    } catch (e) {
      console.error(`[e-invoice-service] decrypt NIC password failed:`, e)
    }
  }
  console.log(
    `[e-invoice-service] callNicIrp: would POST to NIC IRP for invoice ${invoice.id} (sandbox=${config.sandboxMode})`,
  )
  // Phase 4 dev-mode: fall back to mock. Real NIC call is a Phase 5 task
  // (requires a NIC sandbox account + DSC on disk + the IRP payload spec).
  return generateMockIrn(invoice)
}
