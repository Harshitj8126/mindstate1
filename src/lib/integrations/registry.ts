// ════════════════════════════════════════════════════════════════════════════
// INTEGRATIONS HUB — Connector Registry (Phase 2)
// ════════════════════════════════════════════════════════════════════════════
//
// Registers all available IntegrationConnector implementations in the
// provider registry. Phase 2 registers:
//   • Excel/CSV (file upload, read-only)
//   • Google Sheets (OAuth2, read + optional push)
//
// Phase 3+ will register Tally, Zoho, Vyapar here as well.

import { registerConnector, SUPPORTED_PROVIDERS as PHASE1_PROVIDERS } from "./connector-interface"
import { excelConnector } from "./excel-connector"
import { googleSheetsConnector } from "./google-sheets-connector"

// Register the Phase 2 connectors.
registerConnector(excelConnector)
registerConnector(googleSheetsConnector)

// Update the SUPPORTED_PROVIDERS list to mark Excel + Google Sheets as available.
export const SUPPORTED_PROVIDERS = [
  { id: "tally", name: "Tally", supportsPush: true, supportsDelta: true, available: false },
  { id: "zoho", name: "Zoho Books", supportsPush: true, supportsDelta: true, available: false },
  { id: "vyapar", name: "Vyapar", supportsPush: true, supportsDelta: true, available: false },
  { id: "google_sheets", name: "Google Sheets", supportsPush: true, supportsDelta: false, available: true },
  { id: "excel", name: "Excel", supportsPush: false, supportsDelta: false, available: true },
] as const
