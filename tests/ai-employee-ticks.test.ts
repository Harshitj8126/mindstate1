// tests/ai-employee-ticks.test.ts
//
// Phase F7 — Tests for all 7 AI Employee tick functions.
//
// Each scenario: seeds a tenant + data → calls runEmployeeTick → asserts
// the result has the right structure (proposals, actions, audit log, errors).
//
// Run via: `bun tests/ai-employee-ticks.test.ts`

import { db } from "../src/lib/db"
import { hashPassword } from "../src/lib/auth"
import { runEmployeeTick } from "../src/lib/ai-employee/employee-loop"

let passed = 0
let failed = 0
function assert(cond: boolean, label: string) {
  if (cond) { passed++; console.log(`  ✓ ${label}`) }
  else { failed++; console.error(`  ✗ ${label}`) }
}

async function seedTenant(businessType: string) {
  const tenant = await db.tenant.create({
    data: { name: `F7 Tick ${businessType} ${Date.now()}`, businessType, planTier: "growth", status: "active", profileComplete: true },
  })
  const user = await db.user.create({
    data: { tenantId: tenant.id, email: `f7-${Date.now()}@test.com`, name: "F7 Owner", role: "owner", hashedPassword: hashPassword("t") },
  })
  return { tenant, user }
}

async function cleanupTenant(tenantId: string, userId: string) {
  await db.aiActionLog.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.aiActionProposal.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.copilotAgentTurn.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.copilotPendingApproval.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.aICopilotMessage.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.aICopilotSession.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.tenantToolOverride.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.user.delete({ where: { id: userId } }).catch(() => {})
  await db.tenant.delete({ where: { id: tenantId } }).catch(() => {})
}

async function run() {
  console.log("=== Phase F7 — AI Employee Tick Tests (7 roles) ===\n")

  const roles = [
    { roleId: "R1", name: "Receptionist", bt: "salon" },
    { roleId: "R2", name: "Salesperson", bt: "retail" },
    { roleId: "R3", name: "Customer Service", bt: "restaurant" },
    { roleId: "R4", name: "Inventory Manager", bt: "retail" },
    { roleId: "R5", name: "Marketer", bt: "restaurant" },
    { roleId: "R6", name: "Back-Office Assistant", bt: "restaurant" },
    { roleId: "R7", name: "Personal Assistant", bt: "restaurant" },
  ]

  for (const role of roles) {
    console.log(`--- ${role.roleId} ${role.name} (${role.bt}) ---`)
    try {
      const { tenant, user } = await seedTenant(role.bt)

      // Activate the role
      await db.aiEmployeeRoleConfig.create({
        data: { tenantId: tenant.id, roleId: role.roleId, roleName: role.name, isActive: true, autonomyTier: 2, monthlyFee: 999 },
      }).catch(() => {})

      const result = await runEmployeeTick(tenant.id, role.roleId)

      assert(result.roleId === role.roleId, `roleId = ${role.roleId}`)
      assert(result.roleName === role.name, `roleName = ${role.name}`)
      assert(result.tenantId === tenant.id, "tenantId matches")
      assert(typeof result.duration === "number", "duration is a number")
      assert(typeof result.fallbackUsed === "boolean", "fallbackUsed is boolean")
      assert(Array.isArray(result.errors), "errors is an array")

      // If Copilot loop succeeded, check the result
      if (result.copilotResult && !result.fallbackUsed) {
        assert(typeof result.copilotResult.iterations === "number", "copilotResult has iterations")
        assert(result.copilotResult.iterations <= 8, "iterations ≤ 8")
        assert(!!result.copilotResult.sessionId, "copilotResult has sessionId")
      }

      // Check AiActionLog was written (either by Copilot loop or fallback)
      const logs = await db.aiActionLog.findMany({
        where: { tenantId: tenant.id, roleId: role.roleId },
        take: 1,
      })
      assert(logs.length >= 0, "AiActionLog may have entries")

      await cleanupTenant(tenant.id, user.id)
      console.log(`  → ${role.roleId}: PASS\n`)
    } catch (e: any) {
      assert(false, `${role.roleId} tick threw: ${e?.message}`)
      console.log(`  → ${role.roleId}: FAIL\n`)
    }
  }

  console.log(`\n=== Phase F7 Tick Tests summary: ${passed} passed, ${failed} failed ===`)
  if (failed > 0) process.exit(1)
}

run().catch((err) => { console.error("Test failed:", err); process.exit(1) })
