import { db } from "../src/lib/db"
import {
  hashAdminPassword, verifyAdminPassword, signAdminJwt, verifyAdminJwt,
  generateTwoFactorSecret, verifyTwoFactorToken, enforcePasswordPolicy,
  checkIpAllowlist, getSessionTimeout, revokeAllAdminSessions,
} from "../src/lib/admin/auth-service"

let passed = 0, failed = 0
function assert(cond: boolean, label: string) { if (cond) { passed++; console.log(`  ✓ ${label}`) } else { failed++; console.error(`  ✗ ${label}`) } }

async function run() {
  console.log("=== Admin Auth Tests ===\n")

  // 1. Password policy
  console.log("1. Password policy...")
  {
    const valid = enforcePasswordPolicy("MindStack@2026")
    assert(valid.valid, "Valid password passes (MindStack@2026)")
    const weak = enforcePasswordPolicy("short")
    assert(!weak.valid, "Short password fails")
    assert(weak.errors.length > 0, "Weak password has errors")
    const noUpper = enforcePasswordPolicy("password123!")
    assert(!noUpper.valid, "No uppercase fails")
    const noNum = enforcePasswordPolicy("Passwordpass!")
    assert(!noNum.valid, "No number fails")
    const noSymbol = enforcePasswordPolicy("Password123")
    assert(!noSymbol.valid, "No symbol fails")
  }
  console.log()

  // 2. Password hash + verify
  console.log("2. Password hash + verify...")
  {
    const hash = hashAdminPassword("TestPassword@123")
    assert(hash !== "TestPassword@123", "Hash is not the plaintext")
    assert(verifyAdminPassword("TestPassword@123", hash), "Correct password verifies")
    assert(!verifyAdminPassword("WrongPassword@123", hash), "Wrong password fails")
  }
  console.log()

  // 3. Admin JWT
  console.log("3. Admin JWT...")
  {
    const jwt = signAdminJwt({ adminUserId: "test-admin-id", role: "super_admin", scope: null })
    assert(!!jwt, "JWT generated")
    const payload = verifyAdminJwt(jwt)
    assert(!!payload, "JWT verified")
    assert(payload?.adminUserId === "test-admin-id", "adminUserId correct")
    assert(payload?.role === "super_admin", "role correct")
    assert(payload?.isAdmin === true, "isAdmin flag set")
  }
  console.log()

  // 4. 2FA
  console.log("4. 2FA (TOTP)...")
  {
    const { secret, qrCodeUrl } = generateTwoFactorSecret()
    assert(secret.length >= 16, "Secret is base32 (≥16 chars)")
    assert(qrCodeUrl.startsWith("otpauth://totp/"), "QR URL is otpauth format")
    // Can't test actual TOTP verification without a live token — verify structure
    assert(!verifyTwoFactorToken(secret, "000000"), "Random token fails (no match)")
  }
  console.log()

  // 5. IP allowlist
  console.log("5. IP allowlist...")
  {
    assert(checkIpAllowlist(null, "1.2.3.4"), "Null scope allows all")
    assert(checkIpAllowlist({ ipAllowlist: [] }, "1.2.3.4"), "Empty allowlist allows all")
    assert(checkIpAllowlist({ ipAllowlist: ["1.2.3.4"] }, "1.2.3.4"), "Listed IP allowed")
    assert(!checkIpAllowlist({ ipAllowlist: ["1.2.3.4"] }, "5.6.7.8"), "Unlisted IP rejected")
  }
  console.log()

  // 6. Session timeout
  console.log("6. Session timeout...")
  {
    const t = getSessionTimeout()
    assert(t.activeMs === 8 * 60 * 60 * 1000, "Active timeout is 8 hours")
    assert(t.idleMs === 30 * 60 * 1000, "Idle timeout is 30 min")
  }
  console.log()

  // 7. Session revocation
  console.log("7. Session revocation...")
  {
    const adminUser = await db.adminUser.create({
      data: { email: `test-auth-${Date.now()}@mindstack.ai`, hashedPassword: hashAdminPassword("Test@2026Pass"), name: "Test Admin", role: "admin" },
    })
    await revokeAllAdminSessions(adminUser.id)
    const updated = await db.adminUser.findUnique({ where: { id: adminUser.id } })
    assert(!!updated?.tokensInvalidAt, "tokensInvalidAt set")
    await db.adminUser.delete({ where: { id: adminUser.id } })
  }
  console.log()

  console.log(`=== Admin Auth: ${passed} passed, ${failed} failed ===`)
  process.exit(failed > 0 ? 1 : 0)
}

run().catch(e => { console.error(e); process.exit(1) })
