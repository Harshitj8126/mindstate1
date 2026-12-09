// cold-chain-service.ts — cold-chain temperature monitoring for Schedule C
// biologics (vaccines, insulin, monoclonal antibodies) that must be stored
// at 2–8°C.
//
// P3 Pharmacy ERP Phase 3.
//
// In production this would integrate with an IoT temperature logger
// (e.g. Temprec, Sensitech, Coldtrak) that periodically POSTs readings
// to the /api/v1/pharmacy/cold-chain/log endpoint. In dev, the pharmacist
// can manually enter a reading, or a test script can log one.
//
// Out-of-range readings (temperatureC < 2 or > 8) are flagged
// isOutOfRange=true and an alert is generated (alertSent=true after the
// alert is dispatched — currently we just log to console + mark sent).

import { db } from "../db"

// The WHO-recommended cold-chain range for vaccines is 2–8°C. Some biologics
// may allow -25°C; that's a separate freezer range we don't cover here.
const COLD_CHAIN_MIN_C = 2
const COLD_CHAIN_MAX_C = 8

export interface LogTemperatureInput {
  batchId?: string
  temperatureC: number
  loggerDeviceId?: string
  notes?: string
}

export interface ColdChainLogResult {
  id: string
  batchId: string | null
  temperatureC: number
  isOutOfRange: boolean
  alertSent: boolean
  recordedAt: Date
}

/**
 * Log a cold-chain temperature reading.
 *
 * 1. Validates the temperature is a number.
 * 2. Looks up the batch (if batchId given) — adds drug name to the alert.
 * 3. Records the MedColdChainLog row with isOutOfRange flag set automatically.
 * 4. If out of range, dispatches an alert (dev mode: console.warn + mark
 *    alertSent=true). In production, this would push to the pharmacist's
 *    WhatsApp + email + a Slack-style dashboard alert.
 */
export async function logTemperature(
  tenantId: string,
  input: LogTemperatureInput,
): Promise<ColdChainLogResult> {
  if (typeof input.temperatureC !== "number" || !isFinite(input.temperatureC)) {
    throw new Error("temperatureC must be a finite number")
  }

  const isOutOfRange =
    input.temperatureC < COLD_CHAIN_MIN_C || input.temperatureC > COLD_CHAIN_MAX_C

  // Optional: look up the batch for the alert message.
  let batchInfo: { id: string; batchNumber: string; drugName?: string } | null = null
  if (input.batchId) {
    const batch = await db.medBatch.findUnique({
      where: { id: input.batchId },
      select: { id: true, batchNumber: true, drug: { select: { name: true } } },
    })
    if (batch) {
      batchInfo = { id: batch.id, batchNumber: batch.batchNumber, drugName: batch.drug?.name }
    }
  }

  const log = await db.medColdChainLog.create({
    data: {
      tenantId,
      batchId: input.batchId || null,
      temperatureC: input.temperatureC,
      isOutOfRange,
      alertSent: false, // will flip to true after the alert fires
      loggerDeviceId: input.loggerDeviceId || null,
      notes: input.notes || null,
    },
  })

  if (isOutOfRange) {
    const direction = input.temperatureC > COLD_CHAIN_MAX_C ? "above" : "below"
    const msg = batchInfo
      ? `[COLD-CHAIN ALERT] Batch ${batchInfo.batchNumber} (${batchInfo.drugName || "?"}) recorded ${input.temperatureC}°C — ${direction} the 2–8°C safe range. Investigate immediately.`
      : `[COLD-CHAIN ALERT] Temperature ${input.temperatureC}°C is ${direction} the 2–8°C safe range.`

    // DEV MODE: console.error. PROD: push to WhatsApp + email + dashboard alert.
    console.error(msg)

    // Mark alertSent=true so callers know the alert was dispatched.
    await db.medColdChainLog.update({
      where: { id: log.id },
      data: { alertSent: true },
    })
    return { ...log, alertSent: true }
  }

  return log
}

// ─── Temperature history ──────────────────────────────────────────────────────

/**
 * Get the temperature history for a batch, optionally filtered by date range.
 * Returns logs in chronological order (oldest first).
 */
export async function getTemperatureHistory(
  tenantId: string,
  batchId: string,
  dateRange?: { startDate?: Date; endDate?: Date },
) {
  const where: any = { tenantId, batchId }
  if (dateRange?.startDate || dateRange?.endDate) {
    where.recordedAt = {}
    if (dateRange.startDate) where.recordedAt.gte = dateRange.startDate
    if (dateRange.endDate) where.recordedAt.lte = dateRange.endDate
  }
  return db.medColdChainLog.findMany({
    where,
    orderBy: { recordedAt: "asc" },
    select: {
      id: true, batchId: true, temperatureC: true, recordedAt: true,
      isOutOfRange: true, alertSent: true, loggerDeviceId: true, notes: true,
    },
  })
}

// ─── Out-of-range alerts ──────────────────────────────────────────────────────

export interface OutOfRangeAlert {
  batchId: string
  batchNumber: string
  drugName: string | null
  lastReadingC: number
  lastReadingAt: Date
  outOfRangeCount: number
  alertSent: boolean
}

/**
 * Returns all batches that have at least one out-of-range reading in the
 * last 24 hours. Groups by batch + includes the most recent reading + the
 * count of out-of-range events.
 */
export async function getOutOfRangeAlerts(tenantId: string): Promise<OutOfRangeAlert[]> {
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000)

  // Get all out-of-range logs in the last 24h, with batch + drug info.
  const logs = await db.medColdChainLog.findMany({
    where: { tenantId, isOutOfRange: true, recordedAt: { gte: since } },
    orderBy: { recordedAt: "desc" },
    select: {
      id: true, batchId: true, temperatureC: true, recordedAt: true,
      alertSent: true, batch: { select: { batchNumber: true, drug: { select: { name: true } } } },
    },
  })

  // Group by batchId.
  const byBatch = new Map<string, OutOfRangeAlert>()
  for (const log of logs) {
    if (!log.batchId) continue
    const existing = byBatch.get(log.batchId)
    if (!existing) {
      byBatch.set(log.batchId, {
        batchId: log.batchId,
        batchNumber: log.batch?.batchNumber || "(unknown)",
        drugName: log.batch?.drug?.name || null,
        lastReadingC: log.temperatureC,
        lastReadingAt: log.recordedAt,
        outOfRangeCount: 1,
        alertSent: log.alertSent,
      })
    } else {
      existing.outOfRangeCount++
      // Keep the most recent reading (logs are sorted desc, so the first
      // iteration's log is the most recent).
    }
  }
  return Array.from(byBatch.values())
}

// ─── Statistics ───────────────────────────────────────────────────────────────

/**
 * Get cold-chain statistics for a tenant: total readings, out-of-range count,
 * and a compliance percentage (in-range readings / total readings).
 */
export async function getColdChainStats(tenantId: string, sinceDays = 30) {
  const since = new Date(Date.now() - sinceDays * 24 * 60 * 60 * 1000)
  const logs = await db.medColdChainLog.findMany({
    where: { tenantId, recordedAt: { gte: since } },
    select: { temperatureC: true, isOutOfRange: true },
  })
  const total = logs.length
  const outOfRange = logs.filter((l) => l.isOutOfRange).length
  const compliancePct = total === 0 ? 100 : ((total - outOfRange) / total) * 100
  return { total, outOfRange, compliancePct: Math.round(compliancePct * 100) / 100 }
}
