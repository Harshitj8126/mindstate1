// tests/coaching-parent-otp.test.ts
//
// Phase 3 — Coaching ERP AI Edge
// Tests: parent-otp-service.sendOtp, verifyOtp, issueParentJwt, verifyParentJwt,
// getParentScope. Covers: 6-digit padding, hashing, expiry, max attempts,
// JWT issuance + verification + tampering, scope.
//
// Run via: `bun tests/coaching-parent-otp.test.ts`

import { db } from "../src/lib/db"
import { hashPassword, signToken, verifyToken } from "../src/lib/auth"
import {
  sendOtp, verifyOtp, issueParentJwt, verifyParentJwt, getParentScope,
} from "../src/lib/coaching-erp/parent-otp-service"

let passed = 0
let failed = 0
function assert(cond: boolean, label: string) {
  if (cond) { passed++; console.log(`  ✓ ${label}`) }
  else { failed++; console.error(`  ✗ ${label}`) }
}
function assertEqual(actual: any, expected: any, label: string) {
  const eq = JSON.stringify(actual) === JSON.stringify(expected)
  if (eq) { passed++; console.log(`  ✓ ${label}`) }
  else { failed++; console.error(`  ✗ ${label} — expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`) }
}

async function run() {
  console.log("=== Phase 3 — Coaching Parent OTP Test ===\n")

  const unique = Date.now()
  const tenant = await db.tenant.create({
    data: { name: `P3-OTP ${unique}`, businessType: "coaching", planTier: "growth", status: "active", profileComplete: true },
  })
  const user = await db.user.create({
    data: { tenantId: tenant.id, email: `p3-otp-${unique}@test.com`, name: "P3 Owner", role: "owner", hashedPassword: hashPassword("test123") },
  })
  const batch = await db.coachingBatch.create({
    data: { tenantId: tenant.id, name: `Batch ${unique}`, course: "JEE Main", startDate: new Date(), timing: "07:00-10:00" },
  })
  const student = await db.coachingStudent.create({
    data: { tenantId: tenant.id, name: "Aarav Test", phone: "+919876500001", parentName: "Parent", parentPhone: "+919876599999", batchId: batch.id, courseName: "JEE Main", status: "active" },
  })
  console.log(`  Tenant: ${tenant.id} · Student: ${student.id} · Parent: +919876599999`)

  try {
    // ─── 1. sendOtp: 6-digit code, hashed, 10-min expiry ───────────────────
    console.log("\n1. sendOtp — 6-digit code + hash + expiry (otpOverride DI for tests)...")
    {
      // Per audit fix COACHING-ERP-AUDIT-FIXES-LIB-20261012: sendOtp no longer
      // stores the plaintext OTP — the otpCode column is set to "". Tests inject
      // a deterministic OTP via the otpOverride DI parameter, then verify with
      // the same value.
      const r = await sendOtp(tenant.id, "+919876599999", { otpOverride: "123456" })
      assert(!!r.otpId, "sendOtp returns otpId")
      assertEqual(r.dev, true, "sendOtp in dev mode returns dev=true (no WHATSAPP_TOKEN)")

      const otp = await db.coachParentOtp.findUnique({ where: { id: r.otpId } })
      assert(!!otp, "OTP row saved in DB")
      // Plaintext is no longer stored — otpCode column is "" (audit fix).
      assertEqual(otp!.otpCode, "", "otpCode column is empty string (plaintext NOT stored)")
      assert(otp!.otpHash !== "", "otpHash is non-empty (the hash is stored)")
      assert(otp!.otpHash !== "123456", "otpHash ≠ plaintext OTP (is hashed)")
      assert(otp!.otpHash.length > 30, "otpHash is a long salted hash")
      // Expiry within 9-11 min from now (10-min TTL)
      const ttlMs = otp!.expiresAt.getTime() - Date.now()
      assert(ttlMs > 9 * 60 * 1000 && ttlMs < 11 * 60 * 1000, `Expiry ≈ 10 min from now (got ${Math.round(ttlMs / 1000)}s)`)
      assertEqual(otp!.attemptCount, 0, "Initial attemptCount = 0")
      assertEqual(otp!.studentId, student.id, "OTP linked to student by parentPhone lookup")
      assert(otp!.verifiedAt === null, "verifiedAt is null on creation")

      // Validation: bad phone throws
      try {
        await sendOtp(tenant.id, "123")
        assert(false, "Short phone should throw")
      } catch (e: any) { assert(/parentPhone/.test(e.message), `Short phone throws (got: ${e.message})`) }
    }
    console.log()

    // ─── 2. verifyOtp — correct OTP ────────────────────────────────────────
    console.log("2. verifyOtp — correct OTP issues JWT...")
    {
      // Use the deterministic OTP injected in Step 1 via otpOverride.
      const r = await verifyOtp(tenant.id, "+919876599999", "123456")
      assert(!!r.jwt, "verifyOtp returns a JWT")
      assert(r.jwt.length > 50, "JWT is a non-trivial string")
      assertEqual(r.studentId, student.id, "verifyOtp returns studentId")
      assert(r.expiresAt > Date.now(), "expiresAt is in the future (7 days)")
      assert(r.expiresAt > Date.now() + 6 * 24 * 60 * 60 * 1000, "expiresAt ≥ 6 days from now")

      // Verify the OTP is marked verified
      const otp = await db.coachParentOtp.findFirst({
        where: { tenantId: tenant.id, parentPhone: "+919876599999" },
        orderBy: { createdAt: "desc" },
      })
      assert(!!otp!.verifiedAt, "verifiedAt is set after successful verify")
    }
    console.log()

    // ─── 3. verifyOtp — wrong OTP increments attemptCount ───────────────────
    console.log("3. verifyOtp — wrong OTP increments attempt + throws...")
    {
      const sendR = await sendOtp(tenant.id, "+919876599998", { otpOverride: "888888" })
      const originalCode = "888888"

      // Try a wrong code (must be 6 digits, different from the override)
      let wrongCode = "000000"
      if (originalCode === "000000") wrongCode = "111111"

      try {
        await verifyOtp(tenant.id, "+919876599998", wrongCode)
        assert(false, "Wrong OTP should throw")
      } catch (e: any) { assert(/Invalid OTP/.test(e.message), `Wrong OTP throws "Invalid OTP" (got: ${e.message})`) }

      const otpAfter = await db.coachParentOtp.findUnique({ where: { id: sendR.otpId } })
      assertEqual(otpAfter!.attemptCount, 1, "attemptCount incremented to 1 after one wrong attempt")
      assert(otpAfter!.verifiedAt === null, "verifiedAt still null after wrong OTP")

      // 4 more wrong attempts → 5 total → Max attempts exceeded
      for (let i = 0; i < 3; i++) {
        try { await verifyOtp(tenant.id, "+919876599998", wrongCode) } catch {}
      }
      const otpAfter4 = await db.coachParentOtp.findUnique({ where: { id: sendR.otpId } })
      assertEqual(otpAfter4!.attemptCount, 4, "attemptCount = 4 after 4 wrong attempts")

      // 5th wrong attempt → attemptCount = 5
      try { await verifyOtp(tenant.id, "+919876599998", wrongCode) } catch {}
      // 6th attempt → "Max attempts exceeded" (since attemptCount >= 5)
      try {
        await verifyOtp(tenant.id, "+919876599998", originalCode)
        assert(false, "Should throw Max attempts after 5+ wrong attempts")
      } catch (e: any) { assert(/Max attempts/.test(e.message), `Throws "Max attempts exceeded" (got: ${e.message})`) }
    }
    console.log()

    // ─── 4. verifyOtp — expired OTP ────────────────────────────────────────
    console.log("4. verifyOtp — expired OTP...")
    {
      const sendR = await sendOtp(tenant.id, "+919876599997", { otpOverride: "777777" })
      // Manually expire the OTP
      await db.coachParentOtp.update({
        where: { id: sendR.otpId },
        data: { expiresAt: new Date(Date.now() - 60 * 1000) }, // 1 min ago
      })
      try {
        await verifyOtp(tenant.id, "+919876599997", "777777")
        assert(false, "Expired OTP should throw")
      } catch (e: any) { assert(/OTP expired/.test(e.message), `Expired OTP throws "OTP expired" (got: ${e.message})`) }
    }
    console.log()

    // ─── 5. verifyOtp — already-verified OTP ────────────────────────────────
    console.log("5. verifyOtp — already-verified OTP...")
    {
      // Use the student's actual parent phone so the first verify can succeed
      // (the student lookup in verifyOtp needs a matching CoachingStudent row).
      const sendR = await sendOtp(tenant.id, "+919876599999", { otpOverride: "666667" })
      // Verify successfully
      await verifyOtp(tenant.id, "+919876599999", "666667")
      // Try to verify the SAME OTP again → "OTP not found or already used"
      try {
        await verifyOtp(tenant.id, "+919876599999", "666667")
        assert(false, "Re-verify should throw")
      } catch (e: any) { assert(/already used/.test(e.message), `Re-verify throws "already used" (got: ${e.message})`) }
    }
    console.log()

    // ─── 6. issueParentJwt + verifyParentJwt ──────────────────────────────
    console.log("6. issueParentJwt + verifyParentJwt...")
    {
      const jwt = issueParentJwt(tenant.id, student.id)
      assert(!!jwt, "issueParentJwt returns a JWT string")
      assert(jwt.length > 50, "JWT is non-trivial length")

      const auth = verifyParentJwt(jwt)
      assertEqual(auth.tenantId, tenant.id, "verifyParentJwt returns correct tenantId")
      assertEqual(auth.studentId, student.id, "verifyParentJwt returns correct studentId")

      // Verify with the underlying verifyToken to confirm shape
      const payload = verifyToken(jwt)
      assert(!!payload, "Underlying verifyToken confirms signature")
      assertEqual(payload!.role, "parent_portal", "JWT role = parent_portal")
    }
    console.log()

    // ─── 7. verifyParentJwt — tampered JWT ────────────────────────────────
    console.log("7. verifyParentJwt — tampered JWT throws...")
    {
      // Sign a valid JWT then mutate the body
      const jwt = issueParentJwt(tenant.id, student.id)
      const parts = jwt.split(".")
      // Tamper the body (change one char)
      const tamperedBody = parts[0] + "X" // append garbage
      const tampered = `${tamperedBody}.${parts[1]}`
      try {
        verifyParentJwt(tampered)
        assert(false, "Tampered JWT should throw")
      } catch (e: any) { assert(/Invalid JWT/.test(e.message), `Tampered JWT throws "Invalid JWT" (got: ${e.message})`) }

      // Non-parent JWT (e.g. an owner token) should throw "Not a parent-portal JWT"
      const ownerJwt = signToken({ userId: user.id, tenantId: tenant.id, email: user.email, role: "owner" })
      try {
        verifyParentJwt(ownerJwt)
        assert(false, "Non-parent JWT should throw")
      } catch (e: any) { assert(/parent-portal/.test(e.message), `Owner JWT throws "Not a parent-portal JWT" (got: ${e.message})`) }
    }
    console.log()

    // ─── 8. getParentScope ────────────────────────────────────────────────
    console.log("8. getParentScope...")
    {
      const scope = getParentScope(tenant.id, student.id)
      assertEqual(scope.canViewAttendance, true, "canViewAttendance = true")
      assertEqual(scope.canViewFees, true, "canViewFees = true")
      assertEqual(scope.canViewResults, true, "canViewResults = true")
      assertEqual(scope.canRaiseDoubt, true, "canRaiseDoubt = true")
      assertEqual(scope.canPayFees, true, "canPayFees = true")
    }
  } finally {
    console.log("\nCleaning up...")
    try {
      await db.coachParentOtp.deleteMany({ where: { tenantId: tenant.id } })
      await db.coachingStudent.deleteMany({ where: { tenantId: tenant.id } })
      await db.coachingBatch.deleteMany({ where: { tenantId: tenant.id } })
      await db.user.deleteMany({ where: { tenantId: tenant.id } })
      await db.tenant.delete({ where: { id: tenant.id } })
      console.log("  Cleanup done.")
    } catch (e: any) {
      console.error("  Cleanup failed:", e?.message || e)
    }
  }

  console.log(`\n=== Parent OTP: ${passed} passed, ${failed} failed ===`)
  if (failed > 0) process.exit(1)
}

run().catch((e) => { console.error("Test crashed:", e); process.exit(1) })
