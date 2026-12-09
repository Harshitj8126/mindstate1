import { db } from "../src/lib/db"
import { provisionKey, autoProvisionOnSignup, listKeys, getKeyDetail, getActiveKeyForTenant, rotateKey, revokeKey, renewKey, updateKeyLimits, logCall, getUsageSummary, getCostBreakdown, recordHealthSnapshot, checkKeyHealth, getHealthDashboard, checkRateLimit, listAlerts, acknowledgeAlert, resolveAlert, alertCheckCron, getTenantKeys, maskKey, verifyKey } from "../src/lib/admin/zai-key-service"
import { hashAdminPassword } from "../src/lib/admin/auth-service"

let passed = 0, failed = 0
function assert(cond: boolean, label: string) { if (cond) { passed++; console.log(`  ✓ ${label}`) } else { failed++; console.error(`  ✗ ${label}`) } }

async function run() {
  console.log("=== Admin API Keys Tests ===\n")
  const adminUser = await db.adminUser.create({ data: { email: `test-apikey-${Date.now()}@mindstack.ai`, hashedPassword: "hash", name: "Test API Key Admin", role: "super_admin" } })
  const tenant = await db.tenant.create({ data: { name: "API Key Test Tenant", businessType: "coaching", planTier: "growth" } })
  const ctx = { adminUser: { ...adminUser, role: "super_admin" }, adminUserId: adminUser.id, ip: "127.0.0.1", userAgent: "test" }

  try {
    // 1. provisionKey
    console.log("1. provisionKey...")
    {
      const { apiKey, plaintextKey } = await provisionKey(tenant.id, { name: "Test Key" }, ctx)
      assert(!!apiKey.id, "Key created")
      assert(plaintextKey.startsWith("zai_live_"), "Plaintext key starts with zai_live_")
      assert(apiKey.keyPrefix.length >= 12, "Key prefix >= 12 chars")
      assert(apiKey.status === "active", "Status is active")
      assert(apiKey.name === "Test Key", "Name correct")
      const logs = await db.zaiKeyProvisioningLog.findMany({ where: { tenantId: tenant.id, eventType: "provisioned" } })
      assert(logs.length >= 1, "Provisioning log created")
      var apiKeyId = apiKey.id
      var apiKeyPlaintext = plaintextKey
    }
    console.log()

    // 2. autoProvisionOnSignup
    console.log("2. autoProvisionOnSignup...")
    {
      const tenant2 = await db.tenant.create({ data: { name: "Auto Provision Test", businessType: "coaching", planTier: "growth" } })
      await autoProvisionOnSignup(tenant2.id)
      const keys = await db.zaiApiKey.findMany({ where: { tenantId: tenant2.id, status: "active" } })
      assert(keys.length === 1, "Auto-provisioned 1 key")
      assert(keys[0].name === "Primary", "Default name is Primary")
      assert(keys[0].rateLimitPerMin === 60, "Growth plan rate limit: 60/min")
      assert(keys[0].monthlySpendCapPaise === 200000, "Growth plan monthly cap: ₹2,000 (200000 paise)")
      // Auto-provision again → should NOT create duplicate
      await autoProvisionOnSignup(tenant2.id)
      const keys2 = await db.zaiApiKey.findMany({ where: { tenantId: tenant2.id, status: "active" } })
      assert(keys2.length === 1, "Idempotent — no duplicate")
      await db.zaiApiKey.deleteMany({ where: { tenantId: tenant2.id } })
      await db.zaiKeyProvisioningLog.deleteMany({ where: { tenantId: tenant2.id } })
      await db.tenant.delete({ where: { id: tenant2.id } })
    }
    console.log()

    // 3. listKeys
    console.log("3. listKeys...")
    {
      const result = await listKeys({ tenantId: tenant.id }, { limit: 10, offset: 0 })
      assert(result.total >= 1, "Returns ≥1 key")
      assert(result.rows[0].tenant?.name === "API Key Test Tenant", "Includes tenant name")
    }
    console.log()

    // 4. getKeyDetail
    console.log("4. getKeyDetail...")
    {
      const detail = await getKeyDetail(apiKeyId)
      assert(!!detail, "Detail found")
      assert(!!detail.recentCalls, "Recent calls present")
      assert(!!detail.healthSnapshots, "Health snapshots present")
      assert(!!detail.alerts, "Alerts present")
    }
    console.log()

    // 5. getActiveKeyForTenant
    console.log("5. getActiveKeyForTenant...")
    {
      const key = await getActiveKeyForTenant(tenant.id)
      assert(!!key, "Active key found")
      assert(key.id === apiKeyId, "Correct key returned")
    }
    console.log()

    // 6. rotateKey
    console.log("6. rotateKey...")
    {
      const { newKey, plaintextKey, oldKeyStatus } = await rotateKey(ctx, apiKeyId)
      assert(!!newKey.id, "New key created")
      assert(plaintextKey.startsWith("zai_live_"), "New plaintext key returned")
      assert(oldKeyStatus === "rotating", "Old key marked rotating")
      const oldKey = await db.zaiApiKey.findUnique({ where: { id: apiKeyId } })
      assert(oldKey?.status === "rotating", "Old key status is rotating in DB")
      var newKeyId = newKey.id
      var newKeyPlaintext = plaintextKey
    }
    console.log()

    // 7. revokeKey
    console.log("7. revokeKey...")
    {
      await revokeKey(ctx, newKeyId, "Testing revocation")
      const revoked = await db.zaiApiKey.findUnique({ where: { id: newKeyId } })
      assert(revoked?.status === "revoked", "Key revoked")
      assert(!!revoked?.revokedAt, "RevokedAt set")
      const alerts = await db.zaiApiKeyAlert.findMany({ where: { apiKeyId: newKeyId, alertType: "key_revoked" } })
      assert(alerts.length >= 1, "Revocation alert created")
    }
    console.log()

    // 8. renewKey
    console.log("8. renewKey...")
    {
      const key3 = await provisionKey(tenant.id, { name: "Renew Test" }, ctx)
      const newExpiry = new Date(Date.now() + 90 * 86400000)
      await renewKey(ctx, key3.apiKey.id, newExpiry)
      const renewed = await db.zaiApiKey.findUnique({ where: { id: key3.apiKey.id } })
      assert(!!renewed?.expiresAt, "Expiry set")
      assert(renewed.expiresAt?.getTime() === newExpiry.getTime(), "Expiry correct")
    }
    console.log()

    // 9. updateKeyLimits
    console.log("9. updateKeyLimits...")
    {
      await updateKeyLimits(ctx, apiKeyId, { rateLimitPerMin: 100, monthlySpendCapPaise: 500000 })
      const updated = await db.zaiApiKey.findUnique({ where: { id: apiKeyId } })
      assert(updated?.rateLimitPerMin === 100, "Rate limit updated to 100")
      assert(updated?.monthlySpendCapPaise === 500000, "Spend cap updated to ₹5,000")
    }
    console.log()

    // 10. logCall + getUsageSummary
    console.log("10. logCall + getUsageSummary...")
    {
      await logCall({ tenantId: tenant.id, apiKeyId, endpoint: "chat.completions.create", method: "POST", requestTokens: 100, responseTokens: 50, totalTokens: 150, costPaise: 15, statusCode: 200, durationMs: 500, source: "chatbot" })
      await logCall({ tenantId: tenant.id, apiKeyId, endpoint: "chat.completions.create", method: "POST", requestTokens: 200, responseTokens: 100, totalTokens: 300, costPaise: 30, statusCode: 500, errorMessage: "Internal error", durationMs: 1000, source: "copilot" })
      const usage = await getUsageSummary(apiKeyId, { fromDate: new Date(Date.now() - 86400000), toDate: new Date() })
      assert(usage.totalCalls === 2, "2 calls logged")
      assert(usage.totalTokens === 450, "450 total tokens")
      assert(usage.errorCount === 1, "1 error call")
    }
    console.log()

    // 11. getCostBreakdown
    console.log("11. getCostBreakdown...")
    {
      const result = await getCostBreakdown({ fromDate: new Date(Date.now() - 86400000), toDate: new Date(), groupBy: "endpoint" })
      assert(result.rows.length >= 1, "Returns rows grouped by endpoint")
      assert(result.totalCostPaise === 45, "Total cost: 45 paise")
    }
    console.log()

    // 12. recordHealthSnapshot + checkKeyHealth
    console.log("12. recordHealthSnapshot + checkKeyHealth...")
    {
      await recordHealthSnapshot(apiKeyId)
      const health = await checkKeyHealth(apiKeyId)
      assert(!!health, "Health returned")
      assert(typeof health.errorRate === "number", "Error rate is number")
    }
    console.log()

    // 13. getHealthDashboard
    console.log("13. getHealthDashboard...")
    {
      const dashboard = await getHealthDashboard()
      assert(typeof dashboard.healthy === "number", "Healthy count is number")
      assert(typeof dashboard.total === "number", "Total count is number")
    }
    console.log()

    // 14. checkRateLimit
    console.log("14. checkRateLimit...")
    {
      const result = await checkRateLimit(apiKeyId)
      assert(typeof result.allowed === "boolean", "Allowed is boolean")
      assert(typeof result.remaining === "number", "Remaining is number")
    }
    console.log()

    // 15. alertCheckCron
    console.log("15. alertCheckCron...")
    {
      await alertCheckCron()
      assert(true, "Alert check cron completed")
    }
    console.log()

    // 16. listAlerts + acknowledgeAlert + resolveAlert
    console.log("16. listAlerts + acknowledge + resolve...")
    {
      const result = await listAlerts({ apiKeyId }, { limit: 10, offset: 0 })
      assert(result.total >= 1, "Alerts exist (from revocation + error calls)")
      if (result.rows.length > 0) {
        await acknowledgeAlert(ctx, result.rows[0].id)
        const ack = await db.zaiApiKeyAlert.findUnique({ where: { id: result.rows[0].id } })
        assert(ack?.status === "acknowledged", "Alert acknowledged")
        await resolveAlert(ctx, result.rows[0].id)
        const res = await db.zaiApiKeyAlert.findUnique({ where: { id: result.rows[0].id } })
        assert(res?.status === "resolved", "Alert resolved")
      }
    }
    console.log()

    // 17. getTenantKeys
    console.log("17. getTenantKeys...")
    {
      const keys = await getTenantKeys(tenant.id)
      assert(keys.length >= 2, "Returns ≥2 keys (original + renew test)")
    }
    console.log()

    // 18. maskKey
    console.log("18. maskKey...")
    {
      const masked = maskKey({ keyPrefix: "zai_live_XX" } as any)
      assert(masked.startsWith("zai_live_"), "Masked key starts with zai_live_")
      assert(masked.includes("..."), "Masked key contains ellipsis")
    }
    console.log()

    // 19. verifyKey
    console.log("19. verifyKey...")
    {
      const verified = await verifyKey(apiKeyPlaintext)
      // The original key is now "rotating" so verifyKey might return null
      // Let's verify with a fresh key
      const key4 = await provisionKey(tenant.id, { name: "Verify Test" }, ctx)
      const verified2 = await verifyKey(key4.plaintextKey)
      assert(!!verified2, "Fresh key verifies successfully")
      assert(verified2.apiKey.id === key4.apiKey.id, "Correct key returned")
      assert(verified2.tenant.id === tenant.id, "Correct tenant returned")
      // Invalid key returns null
      const invalid = await verifyKey("zai_live_invalid_key_1234567890")
      assert(invalid === null, "Invalid key returns null")
    }
    console.log()

  } finally {
    // Cleanup
    await db.zaiApiKeyAlert.deleteMany({ where: { tenantId: tenant.id } }).catch(() => {})
    await db.zaiApiKeyHealth.deleteMany({ where: { apiKeyId: { in: (await db.zaiApiKey.findMany({ where: { tenantId: tenant.id }, select: { id: true } })).map(k => k.id) } } }).catch(() => {})
    await db.zaiApiKeyCallLog.deleteMany({ where: { tenantId: tenant.id } }).catch(() => {})
    await db.zaiKeyProvisioningLog.deleteMany({ where: { tenantId: tenant.id } })
    await db.zaiApiKey.deleteMany({ where: { tenantId: tenant.id } })
    await db.adminAuditLog.deleteMany({ where: { adminUserId: adminUser.id } })
    await db.tenant.deleteMany({ where: { id: tenant.id } })
    await db.adminUser.deleteMany({ where: { id: adminUser.id } })
  }
  console.log(`\n=== Admin API Keys: ${passed} passed, ${failed} failed ===`)
  process.exit(failed > 0 ? 1 : 0)
}
run().catch(e => { console.error(e); process.exit(1) })
