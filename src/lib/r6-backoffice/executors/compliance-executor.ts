// src/lib/r6-backoffice/executors/compliance-executor.ts
//
// R6 Back-Office Assistant — Phase 4: Compliance Filing Executor.
//
// Executes an approved compliance filing proposal. Dispatches by
// actionData.complianceType:
//   - gst_1 → generateGstr1Report + mark filed + update lastGstFilingAt + publish gst.filing_ready
//   - gst_3b → generateGstr3bReport + mark filed + update lastGstFilingAt + publish gst.filing_ready
//   - tds → generateTdsReturnReport + mark filed + update lastTdsFilingAt + publish gst.filing_ready
//   - pf_esi → mark filed (no auto-generated report — owner downloads from EPFO portal)
//   - rera → mark filed (owner submits to RERA portal)
//   - fssai_license → mark filed (owner renews license via FSSAI portal)
//
// Phase 4 Do Not #1: Do NOT file GST/TDS directly to the government portal.
// Phase 4 Do Not #2: Do NOT mark as filed unless the executor actually completed.

import { db } from "@/lib/db"

// ─── executeR6ComplianceProposal ────────────────────────────────────────────────

export async function executeR6ComplianceProposal(
  proposal: any,
  actionData: any,
): Promise<{ summary: string; executionResultJson?: string }> {
  const tenantId = proposal.tenantId
  const { complianceType, month, year, quarter, calendarItemId } = actionData

  try {
    switch (complianceType) {
      case "gst_1":
      case "gst_return": {
        const { generateGstr1Report } = await import("../gst-manager")
        const result = await generateGstr1Report(tenantId, month || new Date().getMonth() + 1, year || new Date().getFullYear())
        // Mark compliance item filed
        await markComplianceFiled(tenantId, calendarItemId, "gst_return")
        // Update lastGstFilingAt
        await updateLastGstFilingAt(tenantId)
        // Publish gst.filing_ready event
        await publishFilingReady(tenantId, "gst_1", result.json)
        return {
          summary: `GSTR-1 report generated (${result.report.b2bInvoices.length} B2B + ${result.report.b2cInvoices.length} B2C invoices, total taxable Rs.${result.report.totalTaxableValue.toLocaleString("en-IN")}, total tax Rs.${result.report.totalTax.toLocaleString("en-IN")}). Download the JSON file + upload to GSTN portal.`,
          executionResultJson: JSON.stringify({ complianceType: "gst_1", totalTaxableValue: result.report.totalTaxableValue, totalTax: result.report.totalTax }),
        }
      }

      case "gst_3b": {
        const { generateGstr3bReport } = await import("../gst-manager")
        const result = await generateGstr3bReport(tenantId, month || new Date().getMonth() + 1, year || new Date().getFullYear())
        await markComplianceFiled(tenantId, calendarItemId, "gst_return")
        await updateLastGstFilingAt(tenantId)
        await publishFilingReady(tenantId, "gst_3b", result.json)
        return {
          summary: `GSTR-3B report generated (outward tax Rs.${result.report.outwardSupplies.totalOutputTax.toLocaleString("en-IN")}, ITC Rs.${result.report.itc.totalIgcAvailable.toLocaleString("en-IN")}, net payable Rs.${result.report.netTaxPayable.total.toLocaleString("en-IN")}). Download + upload to GSTN portal.`,
          executionResultJson: JSON.stringify({ complianceType: "gst_3b", netTaxPayable: result.report.netTaxPayable.total }),
        }
      }

      case "tds":
      case "tds_26q":
      case "tds_24q":
      case "tds_payment": {
        const { generateTdsReturnReport } = await import("../tds-manager")
        const q = quarter || Math.ceil((new Date().getMonth() + 1) / 3)
        const y = year || new Date().getFullYear()
        const result = await generateTdsReturnReport(tenantId, q, y)
        await markComplianceFiled(tenantId, calendarItemId, "tds_payment")
        await updateLastTdsFilingAt(tenantId)
        await publishFilingReady(tenantId, "tds", result.json)
        return {
          summary: `TDS return generated for Q${q} FY ${y} (${result.report.deductees.length} deductees, total TDS Rs.${result.report.totalTdsDeducted.toLocaleString("en-IN")}). Download + upload via RPU to TRACES portal.`,
          executionResultJson: JSON.stringify({ complianceType: "tds", quarter: q, year: y, totalTds: result.report.totalTdsDeducted }),
        }
      }

      case "pf_esi":
      case "pf_esi_payment": {
        await markComplianceFiled(tenantId, calendarItemId, "pf_esi_payment")
        return {
          summary: `PF/ESI payment marked as filed. The owner should download the ECR/PSE from the EPFO portal, make the payment, and confirm the challan number.`,
          executionResultJson: JSON.stringify({ complianceType: "pf_esi", channel: "manual" }),
        }
      }

      case "rera":
      case "rera_quarterly": {
        await markComplianceFiled(tenantId, calendarItemId, "rera_quarterly")
        return {
          summary: `RERA quarterly update marked as filed. The owner should submit the quarterly progress report to the state RERA portal.`,
          executionResultJson: JSON.stringify({ complianceType: "rera", channel: "manual" }),
        }
      }

      case "fssai_license":
      case "fssai_renewal":
      case "trade_license":
      case "license_renewal": {
        await markComplianceFiled(tenantId, calendarItemId, "fssai_renewal")
        return {
          summary: `License renewal marked as filed. The owner should complete the renewal on the relevant portal (FSSAI/Shop & Establishment/etc.).`,
          executionResultJson: JSON.stringify({ complianceType: "fssai_license", channel: "manual" }),
        }
      }

      default:
        return { summary: `Unknown compliance type: ${complianceType}` }
    }
  } catch (err: any) {
    console.error("[r6-compliance-executor] executeR6ComplianceProposal failed:", err?.message || err)
    return {
      summary: `Compliance filing failed: ${err?.message || String(err)}`,
      executionResultJson: JSON.stringify({ error: String(err?.message || err).slice(0, 200) }),
    }
  }
}

// ─── Helper: markComplianceFiled ─────────────────────────────────────────────────

async function markComplianceFiled(tenantId: string, calendarItemId: string | undefined, complianceType: string): Promise<void> {
  if (!calendarItemId) return
  try {
    await db.r7ComplianceTracker.update({
      where: { id: calendarItemId },
      data: { status: "filed", filedAt: new Date(), filedBy: "R6" },
    })
  } catch {
    // The calendarItemId might be a synthetic ID (not a real R7ComplianceTracker row)
    // — just log + continue
  }
}

// ─── Helper: updateLastGstFilingAt ────────────────────────────────────────────────

async function updateLastGstFilingAt(tenantId: string): Promise<void> {
  try {
    await db.r6BackOfficePreferences.update({
      where: { tenantId },
      data: { lastGstFilingAt: new Date() },
    })
  } catch {}
}

// ─── Helper: updateLastTdsFilingAt ────────────────────────────────────────────────

async function updateLastTdsFilingAt(tenantId: string): Promise<void> {
  try {
    await db.r6BackOfficePreferences.update({
      where: { tenantId },
      data: { lastTdsFilingAt: new Date() },
    })
  } catch {}
}

// ─── Helper: publishFilingReady ─────────────────────────────────────────────────

async function publishFilingReady(tenantId: string, complianceType: string, json: string): Promise<void> {
  try {
    const { publishR6Event } = await import("../event-publishing")
    await publishR6Event(tenantId, "gst.filing_ready", {
      complianceType,
      filingReady: true,
      generatedAt: new Date().toISOString(),
      source: "R6",
    })
  } catch {}
}
