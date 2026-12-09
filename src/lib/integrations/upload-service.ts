// ════════════════════════════════════════════════════════════════════════════
// INTEGRATIONS HUB — Spreadsheet Upload Service (Phase 2)
// ════════════════════════════════════════════════════════════════════════════
//
// Handles file uploads (.xlsx, .xls, .csv) for the Excel connector. Parses
// the file, detects the header row, shows a 5-row sample, and saves an
// upload batch with per-row errors.
//
// The flow:
//   1. Owner uploads a file via POST /api/v1/integrations/spreadsheet/upload
//   2. This service parses it with parseSpreadsheet()
//   3. The API returns the detected headers + 5-row sample
//   4. The owner maps columns via the mapping wizard
//   5. The mapping is saved in integration_field_mappings
//   6. Re-uploading from the same source reuses the saved mapping

import { db } from "../db"
import { parseSpreadsheet, parseDateWithAmbiguity, type ParsedSpreadsheet } from "./excel-connector"
import { writeAudit, AuditActions } from "./audit-log"

// ─── Types ────────────────────────────────────────────────────────────────
export interface UploadAndParseResult {
  batchId: string
  parsed: ParsedSpreadsheet
  errors: { row: number; reason: string }[]
}

// ─── Upload + parse ──────────────────────────────────────────────────────
export async function uploadAndParse(
  tenantId: string,
  connectionId: string,
  actorUserId: string,
  fileBuffer: Buffer,
  filename: string,
): Promise<UploadAndParseResult> {
  // Verify the connection belongs to this tenant.
  const connection = await db.integrationConnection.findFirst({
    where: { id: connectionId, tenantId },
  })
  if (!connection) {
    throw new Error("Connection not found")
  }

  // Parse the spreadsheet.
  const parsed = parseSpreadsheet(fileBuffer, filename)

  // Create the upload batch row.
  const batch = await db.integrationUploadBatch.create({
    data: {
      connectionId,
      filename,
      rowCount: parsed.totalRows,
      rowErrors: "[]", // no errors yet — per-row validation happens during mapping
    },
  })

  // Audit: credential.stored is wrong — this is a data upload. Use a generic action.
  await writeAudit({
    connectionId,
    actor: actorUserId,
    action: "spreadsheet.uploaded",
    afterState: { batchId: batch.id, filename, rowCount: parsed.totalRows, headerRowIndex: parsed.headerRowIndex },
  })

  return {
    batchId: batch.id,
    parsed,
    errors: [],
  }
}

// ─── Validate rows against a field mapping ────────────────────────────────
// After the owner saves a field mapping, this function validates each row
// against the mapping + produces per-row errors (never a silent full-batch
// rejection).
export async function validateRowsWithMapping(
  tenantId: string,
  connectionId: string,
  batchId: string,
  rows: Record<string, any>[],
  mappings: { sourceField: string; canonicalField: string; transformRule?: string }[],
  canonicalType: string,
): Promise<{ valid: number; errors: { row: number; reason: string }[] }> {
  const errors: { row: number; reason: string }[] = []
  let valid = 0

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]
    const rowNum = i + 2 // +2 because row 1 is the header
    const mapped: Record<string, any> = {}
    let rowError: string | null = null

    for (const m of mappings) {
      let value = row[m.sourceField]
      if (m.transformRule && value) {
        if (m.transformRule.startsWith("parse_date")) {
          const result = parseDateWithAmbiguity(value)
          if (result.ambiguous) {
            // Flag ambiguous dates for manual confirmation (Test 2).
            errors.push({ row: rowNum, reason: result.reason || `Ambiguous date in column "${m.sourceField}"` })
          }
          if (!result.date) {
            errors.push({ row: rowNum, reason: `Invalid date in column "${m.sourceField}": "${value}"` })
            rowError = "date_parse_error"
          }
          value = result.date?.toISOString() || value
        }
      }
      mapped[m.canonicalField] = value
    }

    if (rowError) continue
    valid++
  }

  // Update the batch with the per-row errors.
  await db.integrationUploadBatch.update({
    where: { id: batchId },
    data: { rowErrors: JSON.stringify(errors) },
  })

  return { valid, errors }
}

// ─── Get upload batch history ────────────────────────────────────────────
export async function listUploadBatches(
  tenantId: string,
  connectionId: string,
  limit = 20,
) {
  const connection = await db.integrationConnection.findFirst({
    where: { id: connectionId, tenantId },
  })
  if (!connection) return []
  return db.integrationUploadBatch.findMany({
    where: { connectionId },
    orderBy: { uploadedAt: "desc" },
    take: limit,
  })
}
