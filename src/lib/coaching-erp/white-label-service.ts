// src/lib/coaching-erp/white-label-service.ts
//
// Phase 4 — Coaching ERP Moat + Scale
// White-label branding: singleton per tenant, domain verification via DNS
// CNAME check (Node `dns.resolveCname`), branding application to email +
// WhatsApp signatures. PDF branding is a Phase 4 stub (pdf-lib not installed
// — production would swap the MindStack logo + apply tenant colors to
// headings).
//
// See: backups/COACHING-ERP-20261008/PRD-v1.md §4.5 (Phase 4 lib files)
//      backups/COACHING-ERP-20261008/MASTER-PROMPT.md Step 4.2.4

import { db } from "../db"
import { logEvent } from "../api-helpers"
import * as dns from "dns"

// ─── Constants ──────────────────────────────────────────────────────────────
// The CNAME target that the tenant's custom domain must point to. In dev
// this is a placeholder — production would set this to the platform's
// actual CNAME target (e.g. "coaching-erp.mindstack.ai").
const EXPECTED_CNAME_TARGET = process.env.WHITE_LABEL_CNAME_TARGET || "coaching-erp.mindstack.ai"

// ─── Injectable DNS resolver (for tests) ────────────────────────────────────
// Tests can override this via `setDnsResolverForTests` to mock DNS responses
// without touching the real `dns` module (Bun's module namespace is non-
// configurable, so monkey-patching `dns.resolveCname` directly fails).
let _dnsResolver: typeof dns.resolveCname = dns.resolveCname.bind(dns)
export function setDnsResolverForTests(fn: typeof dns.resolveCname | null) {
  _dnsResolver = fn ?? dns.resolveCname.bind(dns)
}

// ─── Types ──────────────────────────────────────────────────────────────────
export interface WhiteLabelPatch {
  appName?: string
  logoUrl?: string | null
  primaryColor?: string
  secondaryColor?: string
  accentColor?: string
  customDomain?: string | null
  faviconUrl?: string | null
  emailFromName?: string | null
  emailFromAddress?: string | null
  whatsappBusinessDisplayName?: string | null
  parentPortalSubdomain?: string | null
  isActive?: boolean
}

export interface DomainVerifyResult {
  verified: boolean
  cnameTarget?: string
  error?: string
}

// ─── getWhiteLabel ──────────────────────────────────────────────────────────
// Returns the singleton CoachWhiteLabelSetting row, or null if no white-
// label has been configured yet.

export async function getWhiteLabel(tenantId: string) {
  const wl = await db.coachWhiteLabelSetting.findUnique({ where: { tenantId } })
  return wl || null
}

// ─── updateWhiteLabel ───────────────────────────────────────────────────────
// Upsert on tenantId (since it's @unique). If creating, appName is required.

export async function updateWhiteLabel(tenantId: string, patch: WhiteLabelPatch) {
  const existing = await db.coachWhiteLabelSetting.findUnique({ where: { tenantId } })
  if (!existing && !patch.appName) {
    throw new Error("appName is required when creating white-label settings")
  }
  const data: any = {}
  if (patch.appName !== undefined) data.appName = patch.appName
  if (patch.logoUrl !== undefined) data.logoUrl = patch.logoUrl
  if (patch.primaryColor !== undefined) data.primaryColor = patch.primaryColor
  if (patch.secondaryColor !== undefined) data.secondaryColor = patch.secondaryColor
  if (patch.accentColor !== undefined) data.accentColor = patch.accentColor
  if (patch.customDomain !== undefined) data.customDomain = patch.customDomain
  if (patch.faviconUrl !== undefined) data.faviconUrl = patch.faviconUrl
  if (patch.emailFromName !== undefined) data.emailFromName = patch.emailFromName
  if (patch.emailFromAddress !== undefined) data.emailFromAddress = patch.emailFromAddress
  if (patch.whatsappBusinessDisplayName !== undefined) data.whatsappBusinessDisplayName = patch.whatsappBusinessDisplayName
  if (patch.parentPortalSubdomain !== undefined) data.parentPortalSubdomain = patch.parentPortalSubdomain
  if (patch.isActive !== undefined) data.isActive = patch.isActive

  const wl = await db.coachWhiteLabelSetting.upsert({
    where: { tenantId },
    update: data,
    create: {
      tenantId,
      appName: patch.appName || "Default",
      ...data,
    },
  })

  await logEvent({
    tenantId,
    eventType: "coaching_white_label_updated",
    properties: { whiteLabelId: wl.id, fields: Object.keys(data) },
  })

  return wl
}

// ─── verifyDomain ──────────────────────────────────────────────────────────
// DNS CNAME check: resolve customDomain's CNAME records and verify it
// points to EXPECTED_CNAME_TARGET. If verified, set domainVerifiedAt = now.
//
// Returns { verified, cnameTarget?, error? }.

export async function verifyDomain(tenantId: string, customDomain: string): Promise<DomainVerifyResult> {
  if (!customDomain || !customDomain.trim()) {
    return { verified: false, error: "customDomain is required" }
  }
  const cleanDomain = customDomain.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "")

  // Resolve CNAME — Node's dns.resolveCname returns an array of strings.
  const cnameRecords = await new Promise<string[]>((resolve) => {
    _dnsResolver(cleanDomain, (err, addresses) => {
      if (err) {
        resolve([])
      } else {
        resolve(addresses || [])
      }
    })
  })

  if (cnameRecords.length === 0) {
    return { verified: false, error: `No CNAME records found for ${cleanDomain}` }
  }

  const matched = cnameRecords.find((c) => c.toLowerCase().includes(EXPECTED_CNAME_TARGET.toLowerCase()))
  if (!matched) {
    return {
      verified: false,
      cnameTarget: cnameRecords[0],
      error: `CNAME target "${cnameRecords[0]}" does not match expected "${EXPECTED_CNAME_TARGET}"`,
    }
  }

  // Verified — set domainVerifiedAt = now
  await db.coachWhiteLabelSetting.update({
    where: { tenantId },
    data: { domainVerifiedAt: new Date(), customDomain: cleanDomain },
  })

  await logEvent({
    tenantId,
    eventType: "coaching_white_label_domain_verified",
    properties: { customDomain: cleanDomain, cnameTarget: matched },
  })

  return { verified: true, cnameTarget: matched }
}

// ─── applyBrandingToPdf ──────────────────────────────────────────────────
// Phase 4 stub — returns the pdfBuffer unchanged. Production would use
// pdf-lib to replace the MindStack logo with wl.logoUrl + apply wl.primaryColor
// to PDF headings.

export async function applyBrandingToPdf(tenantId: string, pdfBuffer: Buffer): Promise<Buffer> {
  // Verify the tenant has white-label settings (don't fail the PDF if not)
  const wl = await getWhiteLabel(tenantId)
  if (!wl) return pdfBuffer
  // Phase 4 stub — return unchanged. Production:
  //   const { PDFDocument, rgb } = await import("pdf-lib")
  //   const pdf = await PDFDocument.load(pdfBuffer)
  //   ... replace logo image, recolor headings ...
  //   return Buffer.from(await pdf.save())
  return pdfBuffer
}

// ─── applyBrandingToEmail ────────────────────────────────────────────────
// String replacement of MindStack name + brand colors in the email HTML.
// Returns the modified HTML.

export async function applyBrandingToEmail(tenantId: string, emailHtml: string): Promise<string> {
  const wl = await getWhiteLabel(tenantId)
  if (!wl) return emailHtml
  let html = emailHtml
  html = html.replace(/MindStack(\s+AI)?/g, wl.appName)
  if (wl.primaryColor) html = html.replace(/#145A32/gi, wl.primaryColor)
  if (wl.secondaryColor) html = html.replace(/#0F4226/gi, wl.secondaryColor)
  if (wl.accentColor) html = html.replace(/#F59E0B/gi, wl.accentColor)
  return html
}

// ─── applyBrandingToWhatsApp ─────────────────────────────────────────────
// Replaces "— MindStack AI" with "— ${wl.whatsappBusinessDisplayName || wl.appName}"

export async function applyBrandingToWhatsApp(tenantId: string, message: string): Promise<string> {
  const wl = await getWhiteLabel(tenantId)
  if (!wl) return message
  const displayName = wl.whatsappBusinessDisplayName || wl.appName
  // Replace the standard signature line (and append one if missing)
  let msg = message.replace(/—\s*MindStack(\s+AI)?/gi, `— ${displayName}`)
  if (!msg.includes(`— ${displayName}`)) {
    msg = `${msg}\n\n— ${displayName}`
  }
  return msg
}
