// ════════════════════════════════════════════════════════════════════════════
// INTEGRATIONS HUB — Connector Interface
// ════════════════════════════════════════════════════════════════════════════
//
// The ONE interface every ERP connector implements. Phase 1 ships the
// interface + a provider registry — the actual Tally/Zoho/Vyapar/Sheets/Excel
// adapters are added in Phase 2+.
//
// Design: mirrors the Phase 8 ConnectorType union + switch pattern from
// src/lib/connector-service.ts:37, extended into a proper TypeScript
// interface so each adapter is a self-contained module.
//
// Zero payment intermediation: pushRecord() moves financial records only.
// No method on this interface can initiate a fund transfer.

// ─── The Connector interface ──────────────────────────────────────────────
export interface IntegrationConnector {
  /** The provider identifier: "tally" | "zoho" | "vyapar" | "google_sheets" | "excel" | ... */
  readonly provider: string

  /** Human-readable name for the UI. */
  readonly displayName: string

  /** Whether this connector supports push (write-back to the source system).
   *  Read-only connectors (e.g. Excel) return false. */
  readonly supportsPush: boolean

  /** Whether this connector supports incremental delta fetch (vs full resync only). */
  readonly supportsDelta: boolean

  /** Establish a connection with the given config + credentials. Returns a
   *  masked display string (e.g. "****@company.com") + optional expiry. */
  connect(config: ConnectorConfig, credentials: ConnectorCredentials): Promise<ConnectResult>

  /** Test that the connection is still valid. Called by the /test endpoint
   *  + by the sync engine before a job starts. Returns { ok, message }. */
  testConnection(connection: SerializedConnection): Promise<TestResult>

  /** Fetch records changed since the given timestamp. Returns canonical
   *  records ready for the sync engine to persist. If `since` is null, does
   *  a full resync (subject to the connector's supportsDelta flag). */
  fetchDelta(connection: SerializedConnection, since: Date | null): AsyncGenerator<CanonicalRecord>

  /** Push a single record back to the source system. Read-only connectors
   *  throw NotSupportedError. */
  pushRecord(connection: SerializedConnection, record: CanonicalRecord): Promise<PushResult>

  /** Map a raw source record to the canonical model. Called by the sync
   *  engine after fetchDelta yields a raw record, before it persists. */
  mapFields(rawRecord: Record<string, any>, mappings: FieldMapping[]): CanonicalRecord

  /** Disconnect — revoke tokens, close sessions, clean up. Called by the
   *  DELETE /connections/:id endpoint. Must be idempotent. */
  disconnect(connection: SerializedConnection): Promise<void>
}

// ─── Supporting types ──────────────────────────────────────────────────────

export interface ConnectorConfig {
  /** Provider-specific non-secret settings (JSON). */
  [key: string]: any
}

export interface ConnectorCredentials {
  /** What type of credential: "oauth" | "api_key" | "agent_token" | "basic_auth" */
  type: string
  /** The actual credential value (OAuth token, API key, agent token, etc.)
   *  This is passed to connect() BEFORE encryption — the connection-service
   *  encrypts it via the Credential Vault before persisting. */
  value: string
  /** Optional refresh token (for OAuth providers that support refresh). */
  refreshToken?: string
  /** Optional expiry (for OAuth tokens with known expiry). */
  expiresAt?: Date
}

export interface ConnectResult {
  /** Masked display for the UI (e.g. "****@company.com"). */
  maskedDisplay: string
  /** Optional expiry for the credential. */
  expiresAt?: Date
  /** Optional: the provider returned a refresh token (stored alongside the
   *  access token in the encrypted payload). */
  refreshToken?: string
}

export interface TestResult {
  ok: boolean
  message: string
}

export interface PushResult {
  ok: boolean
  sourceId?: string
  error?: string
}

export interface SerializedConnection {
  id: string
  tenantId: string
  provider: string
  displayName: string
  config: ConnectorConfig
  /** Decrypted credentials — only available server-side, NEVER sent to the client. */
  credentials?: {
    type: string
    value: string
    refreshToken?: string
    expiresAt?: Date
  }
}

// ─── Canonical data model ─────────────────────────────────────────────────
// The 5 canonical entities the Integrations Hub normalizes everything into.
// Each is a plain interface — no Prisma model (these are transient, used
// during sync; persistence is up to the sync engine's consumer layer).

export interface CanonicalParty {
  id: string
  type: "customer" | "vendor" | "employee" | "other"
  name: string
  email?: string
  phone?: string
  gstin?: string
  pan?: string
  address?: string
  sourceSystem: string
  sourceId: string
}

export interface CanonicalLedgerEntry {
  id: string
  partyId?: string
  date: string
  description: string
  debit?: number
  credit?: number
  account: string
  sourceSystem: string
  sourceId: string
}

export interface CanonicalInvoice {
  id: string
  invoiceNumber: string
  partyId?: string
  date: string
  dueDate?: string
  subtotal: number
  tax: number
  total: number
  currency: string
  status: "draft" | "sent" | "paid" | "partial" | "cancelled"
  sourceSystem: string
  sourceId: string
}

export interface CanonicalItem {
  id: string
  sku: string
  name: string
  description?: string
  unit?: string
  rate: number
  hsnCode?: string
  gstRate?: number
  stockQuantity?: number
  sourceSystem: string
  sourceId: string
}

export interface CanonicalProjectCostSummary {
  id: string
  projectName: string
  totalBudget: number
  totalCommitted: number
  totalActual: number
  totalInvoiced: number
  variance: number
  sourceSystem: string
  sourceId: string
}

export type CanonicalRecord = CanonicalParty | CanonicalLedgerEntry | CanonicalInvoice | CanonicalItem | CanonicalProjectCostSummary

// ─── Field mapping ────────────────────────────────────────────────────────
export interface FieldMapping {
  sourceField: string
  canonicalField: string
  transformRule?: string
}

// ─── Errors ───────────────────────────────────────────────────────────────
export class NotSupportedError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "NotSupportedError"
  }
}

export class ConnectorError extends Error {
  retryable: boolean
  constructor(message: string, retryable: boolean = false) {
    super(message)
    this.name = "ConnectorError"
    this.retryable = retryable
  }
}

// ─── Provider registry ────────────────────────────────────────────────────
const registry = new Map<string, IntegrationConnector>()

export function registerConnector(connector: IntegrationConnector): void {
  registry.set(connector.provider, connector)
}

export function getConnector(provider: string): IntegrationConnector | null {
  return registry.get(provider) ?? null
}

export function listRegisteredProviders(): string[] {
  return Array.from(registry.keys())
}

// ─── Supported providers (Phase 1: none yet — scaffolding only) ──────────
export const SUPPORTED_PROVIDERS = [
  { id: "tally", name: "Tally", supportsPush: true, supportsDelta: true, available: false },
  { id: "zoho", name: "Zoho Books", supportsPush: true, supportsDelta: true, available: false },
  { id: "vyapar", name: "Vyapar", supportsPush: true, supportsDelta: true, available: false },
  { id: "google_sheets", name: "Google Sheets", supportsPush: true, supportsDelta: false, available: false },
  { id: "excel", name: "Excel", supportsPush: false, supportsDelta: false, available: false },
] as const
