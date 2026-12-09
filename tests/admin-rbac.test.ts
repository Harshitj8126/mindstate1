import { canAccess, assertCanAccess, getEffectivePermissions, getSectionsForRole, RBAC_MATRIX, ROLES, SECTIONS } from "../src/lib/admin/rbac-service"
import { db } from "../src/lib/db"
import { seedDefaultRoles } from "../src/lib/admin/rbac-service"

let passed = 0, failed = 0
function assert(cond: boolean, label: string) { if (cond) { passed++; console.log(`  ✓ ${label}`) } else { failed++; console.error(`  ✗ ${label}`) } }

async function run() {
  console.log("=== Admin RBAC Tests ===\n")

  // 1. super_admin full access
  console.log("1. super_admin full access...")
  {
    for (const section of SECTIONS) {
      assert(canAccess({ role: "super_admin" }, section, "write"), `super_admin write ${section}`)
      assert(canAccess({ role: "super_admin" }, section, "read"), `super_admin read ${section}`)
    }
  }
  console.log()

  // 2. support_agent access
  console.log("2. support_agent access...")
  {
    assert(canAccess({ role: "support_agent" }, "support", "write"), "support_agent can write support")
    assert(!canAccess({ role: "support_agent" }, "billing", "write"), "support_agent cannot write billing")
    assert(!canAccess({ role: "support_agent" }, "billing", "read"), "support_agent cannot read billing")
    assert(canAccess({ role: "support_agent" }, "tenants", "read"), "support_agent can read tenants")
    assert(!canAccess({ role: "support_agent" }, "tenants", "write"), "support_agent cannot write tenants")
    assert(canAccess({ role: "support_agent" }, "impersonation", "write"), "support_agent can write impersonation")
  }
  console.log()

  // 3. billing_agent access
  console.log("3. billing_agent access...")
  {
    assert(canAccess({ role: "billing_agent" }, "billing", "write"), "billing_agent can write billing")
    assert(!canAccess({ role: "billing_agent" }, "support", "write"), "billing_agent cannot write support")
    assert(canAccess({ role: "billing_agent" }, "tenants", "read"), "billing_agent can read tenants")
  }
  console.log()

  // 4. assertCanAccess throws
  console.log("4. assertCanAccess throws...")
  {
    try { assertCanAccess({ role: "support_agent" }, "billing", "write"); assert(false, "Should have thrown") }
    catch (e: any) { assert(e.message.includes("Permission denied"), "Throws 'Permission denied'") }
    try { assertCanAccess({ role: "super_admin" }, "billing", "write"); assert(true, "Does not throw for super_admin") }
    catch { assert(false, "Should not throw for super_admin") }
  }
  console.log()

  // 5. getEffectivePermissions
  console.log("5. getEffectivePermissions...")
  {
    const perms = getEffectivePermissions({ role: "support_agent" })
    assert(perms["support"] === "write", "support = write")
    assert(perms["billing"] === "none", "billing = none")
    const superPerms = getEffectivePermissions({ role: "super_admin" })
    assert(superPerms["tenants"] === "write", "super_admin tenants = write")
  }
  console.log()

  // 6. getSectionsForRole
  console.log("6. getSectionsForRole...")
  {
    const sections = getSectionsForRole("support_agent")
    assert(sections.includes("support"), "Includes support")
    assert(!sections.includes("billing"), "Does not include billing")
    const superSections = getSectionsForRole("super_admin")
    assert(superSections.length === SECTIONS.length, "super_admin gets all sections")
  }
  console.log()

  // 7. RBAC_MATRIX completeness
  console.log("7. RBAC_MATRIX completeness...")
  {
    assert(ROLES.length === 7, "7 roles defined")
    for (const role of ROLES) {
      assert(!!RBAC_MATRIX[role], `Matrix exists for ${role}`)
    }
  }
  console.log()

  // 8. seedDefaultRoles (idempotent)
  console.log("8. seedDefaultRoles...")
  {
    await seedDefaultRoles()
    const roles = await db.adminRole.count()
    assert(roles === 7, "7 roles seeded")
    await seedDefaultRoles() // run again
    const rolesAfter2 = await db.adminRole.count()
    assert(rolesAfter2 === 7, "Idempotent (still 7 roles)")
  }
  console.log()

  console.log(`=== Admin RBAC: ${passed} passed, ${failed} failed ===`)
  process.exit(failed > 0 ? 1 : 0)
}

run().catch(e => { console.error(e); process.exit(1) })
