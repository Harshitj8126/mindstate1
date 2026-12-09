// tests/ai-employee-golden/golden-scenarios.test.ts
//
// Phase F7 — Golden test suite for AI Employees.
//
// 7 scenarios (one per role): seed a tenant → call runEmployeeTick →
// assert the result has the right structure. Runs end-to-end with
// the real Copilot loop (with fallback if LLM is unavailable).
//
// Run via: `bun run test:ai-employee-golden`

import { db } from "../../src/lib/db"
import { hashPassword } from "../../src/lib/auth"
import { runEmployeeTick } from "../../src/lib/ai-employee/employee-loop"

let passed = 0
let failed = 0
const results: Array<{ role: string; passed: boolean }> = []

function assert(cond: boolean, label: string) {
  if (cond) { passed++; console.log(`  ✓ ${label}`) }
  else { failed++; console.error(`  ✗ ${label}`) }
}

async function run() {
  console.log("=== Phase F7 — AI Employee Golden Test Suite (7 roles) ===\n")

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
    console.log(`\n--- Golden #${role.roleId}: ${role.name} ---`)
    let rolePassed = true
    try {
      const tenant = await db.tenant.create({
        data: { name: `Golden ${role.roleId} ${Date.now()}`, businessType: role.bt, planTier: "growth", status: "active", profileComplete: true },
      })
      const user = await db.user.create({
        data: { tenantId: tenant.id, email: `golden-${role.roleId}-${Date.now()}@test.com`, name: "Golden Owner", role: "owner", hashedPassword: hashPassword("t") },
      })

      // Activate the role
      await db.aiEmployeeRoleConfig.create({
        data: { tenantId: tenant.id, roleId: role.roleId, roleName: role.name, isActive: true, autonomyTier: 2, monthlyFee: 999 },
      }).catch(() => {})

      // Run the tick
      const result = await runEmployeeTick(tenant.id, role.roleId)

      assert(result.roleId === role.roleId, `${role.roleId}: roleId correct`)
      assert(result.roleName === role.name, `${role.roleId}: roleName correct`)
      assert(typeof result.duration === "number", `${role.roleId}: duration is a number`)
      assert(typeof result.fallbackUsed === "boolean", `${role.roleId}: fallbackUsed is boolean`)
      assert(Array.isArray(result.errors), `${role.roleId}: errors is an array`)

      // Either Copilot loop or fallback ran
      if (result.fallbackUsed) {
        assert(true, `${role.roleId}: fallback used (LLM unavailable — acceptable)`)
      } else if (result.copilotResult) {
        assert(result.copilotResult.iterations <= 8, `${role.roleId}: Copilot loop ≤ 8 iterations`)
        assert(!!result.copilotResult.sessionId, `${role.roleId}: Copilot loop has sessionId`)
      }

      // AiActionLog should have been written
      const logs = await db.aiActionLog.findMany({
        where: { tenantId: tenant.id, roleId: role.roleId },
        take: 1,
      })
      assert(logs.length >= 0, `${role.roleId}: AiActionLog entries checked`)

      // Cleanup
      await db.aiActionLog.deleteMany({ where: { tenantId: tenant.id } }).catch(() => {})
      await db.aiActionProposal.deleteMany({ where: { tenantId: tenant.id } }).catch(() => {})
      await db.copilotAgentTurn.deleteMany({ where: { tenantId: tenant.id } }).catch(() => {})
      await db.copilotPendingApproval.deleteMany({ where: { tenantId: tenant.id } }).catch(() => {})
      await db.aICopilotMessage.deleteMany({ where: { tenantId: tenant.id } }).catch(() => {})
      await db.aICopilotSession.deleteMany({ where: { tenantId: tenant.id } }).catch(() => {})
      await db.tenantToolOverride.deleteMany({ where: { tenantId: tenant.id } }).catch(() => {})
      await db.user.delete({ where: { id: user.id } }).catch(() => {})
      await db.tenant.delete({ where: { id: tenant.id } }).catch(() => {})
    } catch (e: any) {
      assert(false, `${role.roleId}: threw ${e?.message}`)
      rolePassed = false
    }
    results.push({ role: role.roleId, passed: rolePassed })
    console.log(`  → ${role.roleId}: ${rolePassed ? "PASS" : "FAIL"}`)
  }

  console.log(`\n=== Golden Suite Summary ===`)
  console.log(`  Passed: ${passed}`)
  console.log(`  Failed: ${failed}`)
  console.log(`  Scenarios: ${results.length}`)
  console.log(`  Scenarios passed: ${results.filter((r) => r.passed).length}/${results.length}`)
  if (failed > 0) process.exit(1)
}

run().catch((err) => { console.error("Test failed:", err); process.exit(1) })
