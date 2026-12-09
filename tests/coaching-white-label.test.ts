// tests/coaching-white-label.test.ts
//
// Phase 4 — Coaching ERP Moat + Scale
// Tests: white-label-service (getWhiteLabel, updateWhiteLabel, verifyDomain,
// applyBrandingToEmail, applyBrandingToWhatsApp, applyBrandingToPdf).
//
// DNS tests monkey-patch `dns.resolveCname` (no real network calls — the
// tests are offline-deterministic).
//
// Run via: `bun tests/coaching-white-label.test.ts`

import { db } from "../src/lib/db"
import { hashPassword, signToken } from "../src/lib/auth"
import {
  getWhiteLabel, updateWhiteLabel, verifyDomain,
  applyBrandingToEmail, applyBrandingToWhatsApp, applyBrandingToPdf,
  setDnsResolverForTests,
} from "../src/lib/coaching-erp/white-label-service"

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

// DNS mocking: we use setDnsResolverForTests exported by the
// white-label-service to inject a mock resolver. Bun's module namespace is
// non-configurable, so direct monkey-patching of dns.resolveCname fails.
function patchResolveCname(fn: any) {
  setDnsResolverForTests(fn as any)
}
function restoreResolveCname() {
  setDnsResolverForTests(null)
}

async function run() {
  console.log("=== Phase 4 — Coaching White-Label Test ===\n")

  const unique = Date.now()
  const tenant = await db.tenant.create({
    data: { name: `P4-WL ${unique}`, businessType: "coaching", planTier: "growth", status: "active", profileComplete: true },
  })
  const user = await db.user.create({
    data: { tenantId: tenant.id, email: `p4-wl-${unique}@test.com`, name: "P4 Owner", role: "owner", hashedPassword: hashPassword("test123") },
  })
  const token = signToken({ userId: user.id, tenantId: tenant.id, email: user.email, role: user.role })
  console.log(`  Tenant: ${tenant.id}`)

  try {
    // ─── 1. getWhiteLabel (no settings yet → null) ───────────────────────
    console.log("\n1. getWhiteLabel (no settings)...")
    {
      const wl = await getWhiteLabel(tenant.id)
      assertEqual(wl, null, "getWhiteLabel returns null when no settings exist")
    }

    // ─── 2. updateWhiteLabel (create) ──────────────────────────────────
    console.log("\n2. updateWhiteLabel (create)...")
    {
      const wl = await updateWhiteLabel(tenant.id, {
        appName: "BrightMinds Academy",
        logoUrl: "https://example.com/logo.png",
        primaryColor: "#FF5733",
        secondaryColor: "#C70039",
        accentColor: "#FFC300",
        faviconUrl: "https://example.com/favicon.ico",
        emailFromName: "BrightMinds",
        emailFromAddress: "noreply@brightminds.example.com",
        whatsappBusinessDisplayName: "BrightMinds Academy",
        parentPortalSubdomain: "parents",
      })
      assert(!!wl.id, "updateWhiteLabel returns the created white-label row")
      assertEqual(wl.appName, "BrightMinds Academy", "appName set")
      assertEqual(wl.primaryColor, "#FF5733", "primaryColor set")
      assertEqual(wl.secondaryColor, "#C70039", "secondaryColor set")
      assertEqual(wl.accentColor, "#FFC300", "accentColor set")
      assertEqual(wl.emailFromAddress, "noreply@brightminds.example.com", "emailFromAddress set")
      assertEqual(wl.whatsappBusinessDisplayName, "BrightMinds Academy", "whatsappBusinessDisplayName set")
      assertEqual(wl.parentPortalSubdomain, "parents", "parentPortalSubdomain set")
    }

    // ─── 3. updateWhiteLabel (update — singleton enforcement) ───────────
    console.log("\n3. updateWhiteLabel (update — patches fields, no new row)...")
    {
      const countBefore = await db.coachWhiteLabelSetting.count({ where: { tenantId: tenant.id } })
      assertEqual(countBefore, 1, "Only 1 row exists before second update")

      const wl = await updateWhiteLabel(tenant.id, {
        appName: "BrightMinds Academy v2",
        primaryColor: "#00AA00",
      })
      assertEqual(wl.appName, "BrightMinds Academy v2", "appName updated")
      assertEqual(wl.primaryColor, "#00AA00", "primaryColor updated")
      // Verify secondaryColor wasn't lost
      assertEqual(wl.secondaryColor, "#C70039", "secondaryColor preserved on partial patch")
      assertEqual(wl.accentColor, "#FFC300", "accentColor preserved on partial patch")

      const countAfter = await db.coachWhiteLabelSetting.count({ where: { tenantId: tenant.id } })
      assertEqual(countAfter, 1, "Still only 1 row after second update (singleton enforced)")

      // Re-read to confirm
      const reRead = await getWhiteLabel(tenant.id)
      assertEqual(reRead?.appName, "BrightMinds Academy v2", "getWhiteLabel returns updated appName")
      assertEqual(reRead?.primaryColor, "#00AA00", "getWhiteLabel returns updated primaryColor")
    }

    // ─── 4. updateWhiteLabel (create requires appName) ───────────────
    console.log("\n4. updateWhiteLabel (create without appName → throws)...")
    {
      const freshTenant = await db.tenant.create({
        data: { name: `P4-WL-noAppName ${unique}`, businessType: "coaching", planTier: "growth", status: "active", profileComplete: true },
      })
      try {
        await updateWhiteLabel(freshTenant.id, { primaryColor: "#FF0000" })
        assert(false, "Should have thrown 'appName is required when creating white-label settings'")
      } catch (e: any) {
        assert(/appName is required/i.test(e.message), `Throws "appName is required" (got: ${e.message})`)
      }
      // Cleanup
      await db.tenant.delete({ where: { id: freshTenant.id } })
    }

    // ─── 5. verifyDomain (valid CNAME) ─────────────────────────────────
    console.log("\n5. verifyDomain (valid CNAME)...")
    {
      // Monkey-patch dns.resolveCname to return a valid CNAME target
      const expectedCname = "coaching-erp.mindstack.ai"
      patchResolveCname((domain: string, cb: any) => {
        cb(null, [expectedCname])
      })

      const result = await verifyDomain(tenant.id, "academy.example.com")
      assertEqual(result.verified, true, "verifyDomain returns verified=true with valid CNAME")
      assertEqual(result.cnameTarget, expectedCname, `cnameTarget = "${expectedCname}"`)
      assert(!result.error, "No error in result")

      // Verify domainVerifiedAt was set on the white-label row
      const wl = await getWhiteLabel(tenant.id)
      assert(!!wl?.domainVerifiedAt, "domainVerifiedAt set on the white-label row")
      assert(wl!.domainVerifiedAt instanceof Date, "domainVerifiedAt is a Date")

      // Restore the original resolveCname
      restoreResolveCname()
    }

    // ─── 6. verifyDomain (no CNAME) ───────────────────────────────────
    console.log("\n6. verifyDomain (no CNAME / DNS error)...")
    {
      // Monkey-patch dns.resolveCname to return an error (no CNAME)
      patchResolveCname((domain: string, cb: any) => {
        cb(new Error("ENOTFOUND"), null)
      })

      const result = await verifyDomain(tenant.id, "no-cname.example.com")
      assertEqual(result.verified, false, "verifyDomain returns verified=false when no CNAME")
      assert(!!result.error, "Error message is set when no CNAME")
      assert(/No CNAME/i.test(result.error || ""), `Error mentions "No CNAME" (got: ${result.error})`)

      // Restore
      restoreResolveCname()
    }

    // ─── 7. verifyDomain (wrong CNAME target) ──────────────────────────
    console.log("\n7. verifyDomain (wrong CNAME target)...")
    {
      patchResolveCname((domain: string, cb: any) => {
        cb(null, ["some-other-target.example.com"])
      })

      const result = await verifyDomain(tenant.id, "wrong-cname.example.com")
      assertEqual(result.verified, false, "verifyDomain returns verified=false with wrong CNAME")
      assert(!!result.error, "Error message is set with wrong CNAME")

      // Restore
      restoreResolveCname()
    }

    // ─── 8. verifyDomain (empty domain → returns error) ──────────────
    console.log("\n8. verifyDomain (empty customDomain)...")
    {
      const result = await verifyDomain(tenant.id, "")
      assertEqual(result.verified, false, "Empty domain returns verified=false")
      assert(!!result.error, "Empty domain returns an error")
    }

    // ─── 9. applyBrandingToEmail (replaces MindStack + colors) ────────
    console.log("\n9. applyBrandingToEmail (replaces MindStack + colors)...")
    {
      // Update WL back to "BrightMinds Academy" with specific colors for the test
      await updateWhiteLabel(tenant.id, {
        appName: "BrightMinds Academy",
        primaryColor: "#FF5733",
        secondaryColor: "#C70039",
        accentColor: "#FFC300",
      })

      const html = `
        <h1 style="color: #145A32">Welcome to MindStack AI</h1>
        <p>Powered by MindStack</p>
        <div style="background: #0F4226">Footer</div>
        <span style="color: #F59E0B">Accent</span>
      `
      const branded = await applyBrandingToEmail(tenant.id, html)
      assert(branded.includes("BrightMinds Academy"), "Branded HTML includes the new appName")
      assert(!/MindStack/.test(branded), "Branded HTML no longer contains 'MindStack'")
      assert(branded.includes("#FF5733"), "Branded HTML includes the new primaryColor (#FF5733)")
      assert(!branded.includes("#145A32"), "Branded HTML no longer contains the old primaryColor (#145A32)")
      assert(branded.includes("#C70039"), "Branded HTML includes the new secondaryColor (#C70039)")
      assert(branded.includes("#FFC300"), "Branded HTML includes the new accentColor (#FFC300)")
    }

    // ─── 10. applyBrandingToWhatsApp (replaces signature) ─────────────
    console.log("\n10. applyBrandingToWhatsApp (appends signature)...")
    {
      const msg = "Hi parent! Your child's attendance for today: Present.\n\n— MindStack AI"
      const branded = await applyBrandingToWhatsApp(tenant.id, msg)
      assert(branded.includes("— BrightMinds Academy"), "Branded WhatsApp message has the new signature")
      assert(!/MindStack/.test(branded), "Branded WhatsApp message no longer contains 'MindStack'")
    }
    {
      // When there's no existing signature, one should be appended
      const msg = "Hi parent! Your child's attendance for today: Present."
      const branded = await applyBrandingToWhatsApp(tenant.id, msg)
      assert(branded.includes("— BrightMinds Academy"), "Signature appended when missing")
    }

    // ─── 11. applyBrandingToPdf (Phase 4 stub — buffer unchanged) ─────
    console.log("\n11. applyBrandingToPdf (Phase 4 stub — buffer unchanged)...")
    {
      const buf = Buffer.from("Hello PDF world", "utf-8")
      const branded = await applyBrandingToPdf(tenant.id, buf)
      assert(Buffer.isBuffer(branded), "applyBrandingToPdf returns a Buffer")
      assertEqual(branded.length, buf.length, `Buffer length unchanged (Phase 4 stub) — got: ${branded.length}, expected: ${buf.length}`)
      assertEqual(branded.toString("utf-8"), buf.toString("utf-8"), "Buffer content unchanged (Phase 4 stub)")
    }

    // ─── 12. applyBrandingToEmail (no WL → unchanged) ─────────────────
    console.log("\n12. applyBrandingToEmail (no WL → unchanged)...")
    {
      const freshTenant = await db.tenant.create({
        data: { name: `P4-WL-nobl ${unique}`, businessType: "coaching", planTier: "growth", status: "active", profileComplete: true },
      })
      const html = "<h1>Welcome to MindStack</h1>"
      const branded = await applyBrandingToEmail(freshTenant.id, html)
      assertEqual(branded, html, "applyBrandingToEmail returns unchanged HTML when no WL exists")
      await db.tenant.delete({ where: { id: freshTenant.id } })
    }

    console.log()
  } finally {
    // ─── Cleanup ──────────────────────────────────────────────────────
    console.log("\nCleanup...")
    const cleanupStart = Date.now()
    // Restore the original resolveCname (in case the test exited mid-patch)
    restoreResolveCname()
    await db.coachWhiteLabelSetting.deleteMany({ where: { tenantId: tenant.id } })
    await db.aiActionProposal.deleteMany({ where: { tenantId: tenant.id } })
    await db.analyticsEvent.deleteMany({ where: { tenantId: tenant.id } })
    await db.user.deleteMany({ where: { tenantId: tenant.id } })
    await db.tenant.delete({ where: { id: tenant.id } })
    console.log(`  Cleanup done in ${Date.now() - cleanupStart}ms`)
  }

  console.log(`\n=== Test summary: ${passed} passed, ${failed} failed ===`)
  process.exit(failed > 0 ? 1 : 0)
}

run().catch((e) => {
  console.error("Fatal:", e)
  process.exit(1)
})
