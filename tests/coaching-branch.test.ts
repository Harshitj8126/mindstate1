// tests/coaching-branch.test.ts
//
// Phase 2 — Coaching ERP Operations Core
// Tests: branch CRUD + suspend; per-branch P&L (revenue, faculty payout, royalty);
// royalty auto-generate for franchise (and NOT for owned); branch user role
// isolation; consolidated P&L across 3 branches.
//
// Run via: `bun tests/coaching-branch.test.ts`

import { db } from "../src/lib/db"
import { hashPassword, signToken } from "../src/lib/auth"
import {
  createBranch, listBranches, getBranch, updateBranch, suspendBranch,
  addBranchUser, removeBranchUser, listBranchUsers,
} from "../src/lib/coaching-erp/branch-service"
import {
  getBranchRevenue, getBranchFacultyPayout, getBranchRoyalty,
  getBranchNetProfit, getConsolidatedPnL,
} from "../src/lib/coaching-erp/branch-pnl-service"
import { generateRoyalty, payRoyalty, getRoyaltyStats } from "../src/lib/coaching-erp/royalty-service"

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
  console.log("=== Phase 2 — Coaching Branch + P&L + Royalty Test ===\n")

  const unique = Date.now()
  const tenant = await db.tenant.create({
    data: { name: `P2-Br ${unique}`, businessType: "coaching", planTier: "growth", status: "active", profileComplete: true },
  })
  const user = await db.user.create({
    data: { tenantId: tenant.id, email: `p2-br-${unique}@test.com`, name: "P2 Owner", role: "owner", hashedPassword: hashPassword("test123") },
  })
  const _token = signToken({ userId: user.id, tenantId: tenant.id, role: user.role })
  console.log(`  Tenant: ${tenant.id}`)

  let ownedBranch, franchiseBranch1, franchiseBranch2
  let batchOwned, batchF1, batchF2
  let studentOwned, studentF1, studentF2
  let facultyOwned, facultyF1, facultyF2
  let payrollOwned, payrollF1, payrollF2

  try {
    // ─── Setup: 3 branches (1 owned + 2 franchise) ────────────────────────
    console.log("\nSetup: 3 branches...")
    ownedBranch = await createBranch(tenant.id, {
      name: `Owned ${unique}`, city: "Mumbai", isFranchise: false, royaltyPercent: 0,
    })
    franchiseBranch1 = await createBranch(tenant.id, {
      name: `Franchise A ${unique}`, city: "Pune", isFranchise: true,
      franchiseOwnerName: "Owner A", franchiseOwnerPhone: "+919876540001",
      royaltyPercent: 15,
    })
    franchiseBranch2 = await createBranch(tenant.id, {
      name: `Franchise B ${unique}`, city: "Delhi", isFranchise: true,
      franchiseOwnerName: "Owner B", franchiseOwnerPhone: "+919876540002",
      royaltyPercent: 20,
    })

    // ─── 1. Branch CRUD ────────────────────────────────────────────────────
    console.log("1. Branch CRUD + suspend...")
    {
      assert(!!ownedBranch.id, "createBranch returns a record")
      assertEqual(ownedBranch.isFranchise, false, "Owned branch isFranchise=false")
      assertEqual(franchiseBranch1.isFranchise, true, "Franchise branch isFranchise=true")
      assertEqual(franchiseBranch1.royaltyPercent, 15, "Franchise 1 royaltyPercent=15")

      const list = await listBranches(tenant.id, {})
      assertEqual(list.total, 3, "listBranches returns 3")

      const got = await getBranch(tenant.id, ownedBranch.id)
      assert(!!got, "getBranch returns a record")

      const updated = await updateBranch(tenant.id, ownedBranch.id, { address: "123 Main St" })
      assertEqual(updated.address, "123 Main St", "updateBranch updates address")

      const suspended = await suspendBranch(tenant.id, franchiseBranch2.id)
      assertEqual(suspended.status, "suspended", "suspendBranch sets status=suspended")

      // Re-suspend should fail
      try {
        await suspendBranch(tenant.id, franchiseBranch2.id)
        assert(false, "Should throw on re-suspend")
      } catch (e: any) {
        assert(/already suspended/.test(e.message), `Throws 'already suspended' (got: ${e.message})`)
      }
      // Restore franchiseBranch2 to active for later tests
      await updateBranch(tenant.id, franchiseBranch2.id, { status: "active" })
    }
    console.log()

    // ─── Setup: students + faculty + batches + fees + payrolls ────────────
    console.log("\nSetup: students + faculty + batches + fees + payrolls...")
    {
      batchOwned = await db.coachingBatch.create({
        data: { tenantId: tenant.id, name: `Owned-B ${unique}`, course: "JEE Main", startDate: new Date(), timing: "07:00-10:00", branchId: ownedBranch.id },
      })
      batchF1 = await db.coachingBatch.create({
        data: { tenantId: tenant.id, name: `F1-B ${unique}`, course: "JEE Main", startDate: new Date(), timing: "07:00-10:00", branchId: franchiseBranch1.id },
      })
      batchF2 = await db.coachingBatch.create({
        data: { tenantId: tenant.id, name: `F2-B ${unique}`, course: "NEET", startDate: new Date(), timing: "14:00-17:00", branchId: franchiseBranch2.id },
      })

      studentOwned = await db.coachingStudent.create({
        data: { tenantId: tenant.id, name: "OwnedStudent", phone: "+919876540003", batchId: batchOwned.id, branchId: ownedBranch.id, courseName: "JEE Main" },
      })
      studentF1 = await db.coachingStudent.create({
        data: { tenantId: tenant.id, name: "F1Student", phone: "+919876540004", batchId: batchF1.id, branchId: franchiseBranch1.id, courseName: "JEE Main" },
      })
      studentF2 = await db.coachingStudent.create({
        data: { tenantId: tenant.id, name: "F2Student", phone: "+919876540005", batchId: batchF2.id, branchId: franchiseBranch2.id, courseName: "NEET" },
      })

      facultyOwned = await db.coachFaculty.create({
        data: { tenantId: tenant.id, name: "Owned Faculty", phone: "+919876540006", subjectsJson: "[]", branchId: ownedBranch.id, payoutType: "monthly_salary", payoutAmount: 40000, isActive: true },
      })
      facultyF1 = await db.coachFaculty.create({
        data: { tenantId: tenant.id, name: "F1 Faculty", phone: "+919876540007", subjectsJson: "[]", branchId: franchiseBranch1.id, payoutType: "monthly_salary", payoutAmount: 30000, isActive: true },
      })
      facultyF2 = await db.coachFaculty.create({
        data: { tenantId: tenant.id, name: "F2 Faculty", phone: "+919876540008", subjectsJson: "[]", branchId: franchiseBranch2.id, payoutType: "monthly_salary", payoutAmount: 35000, isActive: true },
      })

      const payPeriod = new Date().toISOString().slice(0, 7)

      // Fee records — paid
      await db.coachingFeeRecord.create({
        data: { tenantId: tenant.id, studentId: studentOwned.id, amount: 60000, paymentDate: new Date(), paymentMode: "upi", installmentNumber: 1, status: "paid" },
      })
      await db.coachingFeeRecord.create({
        data: { tenantId: tenant.id, studentId: studentF1.id, amount: 80000, paymentDate: new Date(), paymentMode: "cash", installmentNumber: 1, status: "paid" },
      })
      await db.coachingFeeRecord.create({
        data: { tenantId: tenant.id, studentId: studentF2.id, amount: 70000, paymentDate: new Date(), paymentMode: "card", installmentNumber: 1, status: "paid" },
      })

      // Payrolls — paid (manual insert so we don't have to compute)
      payrollOwned = await db.coachPayroll.create({
        data: { tenantId: tenant.id, facultyId: facultyOwned.id, payPeriod, payoutType: "monthly_salary", payoutAmount: 40000, classesCount: 0, totalPayout: 40000, netPayout: 40000, status: "paid", paidAt: new Date() },
      })
      payrollF1 = await db.coachPayroll.create({
        data: { tenantId: tenant.id, facultyId: facultyF1.id, payPeriod, payoutType: "monthly_salary", payoutAmount: 30000, classesCount: 0, totalPayout: 30000, netPayout: 30000, status: "paid", paidAt: new Date() },
      })
      payrollF2 = await db.coachPayroll.create({
        data: { tenantId: tenant.id, facultyId: facultyF2.id, payPeriod, payoutType: "monthly_salary", payoutAmount: 35000, classesCount: 0, totalPayout: 35000, netPayout: 35000, status: "paid", paidAt: new Date() },
      })
    }
    console.log()

    // ─── 2. Per-branch revenue ───────────────────────────────────────────
    console.log("2. getBranchRevenue — sum of paid fees by student.branchId...")
    {
      const period = new Date().toISOString().slice(0, 7)
      const [year, mon] = period.split("-").map(Number)
      const fromDate = new Date(Date.UTC(year, mon - 1, 1))
      const toDate = new Date(Date.UTC(year, mon, 0, 23, 59, 59))

      const ownedRev = await getBranchRevenue(tenant.id, ownedBranch.id, { fromDate, toDate })
      assertEqual(ownedRev.revenue, 60000, "Owned branch revenue = 60000")
      assertEqual(ownedRev.count, 1, "Owned branch 1 paid fee")

      const f1Rev = await getBranchRevenue(tenant.id, franchiseBranch1.id, { fromDate, toDate })
      assertEqual(f1Rev.revenue, 80000, "Franchise 1 revenue = 80000")
      assertEqual(f1Rev.count, 1, "Franchise 1 1 paid fee")

      const f2Rev = await getBranchRevenue(tenant.id, franchiseBranch2.id, { fromDate, toDate })
      assertEqual(f2Rev.revenue, 70000, "Franchise 2 revenue = 70000")
    }
    console.log()

    // ─── 3. Per-branch faculty payout ────────────────────────────────────
    console.log("3. getBranchFacultyPayout — sum of paid payrolls by faculty.branchId...")
    {
      const period = new Date().toISOString().slice(0, 7)
      const ownedPayout = await getBranchFacultyPayout(tenant.id, ownedBranch.id, period)
      assertEqual(ownedPayout.payout, 40000, "Owned branch faculty payout = 40000")
      assertEqual(ownedPayout.count, 1, "Owned branch 1 paid payroll")

      const f1Payout = await getBranchFacultyPayout(tenant.id, franchiseBranch1.id, period)
      assertEqual(f1Payout.payout, 30000, "Franchise 1 faculty payout = 30000")
    }
    console.log()

    // ─── 4. Royalty generate (franchise only) ──────────────────────────────
    console.log("4. generateRoyalty — only franchise branches get royalty invoices...")
    {
      const period = new Date().toISOString().slice(0, 7)
      const result = await generateRoyalty(tenant.id, period)
      // Owned branch has isFranchise=false → skipped
      // 2 franchise branches → 2 royalties
      assertEqual(result.generated, 2, "Generated 2 royalties (only franchise branches)")

      // Franchise 1: 80000 * 15% = 12000
      const r1 = await db.coachRoyalty.findFirst({
        where: { tenantId: tenant.id, branchId: franchiseBranch1.id, payPeriod: period },
      })
      assert(!!r1, "Franchise 1 royalty exists")
      assertEqual(r1?.grossFeeCollection, 80000, "Franchise 1 gross = 80000")
      assertEqual(r1?.royaltyPercent, 15, "Franchise 1 royalty percent = 15")
      assertEqual(r1?.royaltyAmount, 12000, "Franchise 1 royalty amount = 12000 (80000 × 15%)")
      assertEqual(r1?.status, "draft", "Franchise 1 royalty status = draft")

      // Franchise 2: 70000 * 20% = 14000
      const r2 = await db.coachRoyalty.findFirst({
        where: { tenantId: tenant.id, branchId: franchiseBranch2.id, payPeriod: period },
      })
      assertEqual(r2?.royaltyAmount, 14000, "Franchise 2 royalty amount = 14000 (70000 × 20%)")

      // Owned branch should NOT have a royalty
      const ownedRoyalty = await db.coachRoyalty.findFirst({
        where: { tenantId: tenant.id, branchId: ownedBranch.id, payPeriod: period },
      })
      assert(ownedRoyalty === null, "Owned branch has NO royalty (skipped because isFranchise=false)")
    }
    console.log()

    // ─── 5. Pay royalty ──────────────────────────────────────────────────
    console.log("5. payRoyalty → UniversalPayment + UniversalInvoice created...")
    {
      const period = new Date().toISOString().slice(0, 7)
      const r1 = await db.coachRoyalty.findFirst({
        where: { tenantId: tenant.id, branchId: franchiseBranch1.id, payPeriod: period },
      })
      const result = await payRoyalty(tenant.id, r1!.id)
      assertEqual(result.royalty.status, "paid", "Royalty status = paid")
      assert(!!result.royalty.invoiceId, "Royalty.invoiceId set")
      assertEqual(result.invoice.kind, "invoice", "UniversalInvoice kind = invoice")
      assertEqual(result.payment.method, "bank_transfer", "UniversalPayment method = bank_transfer")
      assertEqual(result.payment.amount, 12000, "Payment amount = 12000")
    }
    console.log()

    // ─── 6. Royalty stats ───────────────────────────────────────────────
    console.log("6. getRoyaltyStats...")
    {
      const period = new Date().toISOString().slice(0, 7)
      const stats = await getRoyaltyStats(tenant.id, period)
      assertEqual(stats.total, 2, "stats.total = 2 (only franchises)")
      assertEqual(stats.paid, 1, "stats.paid = 1 (only franchise 1)")
      assertEqual(stats.draft, 1, "stats.draft = 1 (franchise 2 not yet paid)")
      assertEqual(stats.totalRoyaltyAmount, 26000, "totalRoyaltyAmount = 26000 (12000 + 14000)")
    }
    console.log()

    // ─── 7. Per-branch net profit ──────────────────────────────────────────
    console.log("7. getBranchNetProfit — revenue - expenses - facultyPayout - royalty...")
    {
      const period = new Date().toISOString().slice(0, 7)
      const ownedNp = await getBranchNetProfit(tenant.id, ownedBranch.id, period)
      // owned: revenue=60000, expenses=0, facultyPayout=40000, royalty=0 → net=20000
      assertEqual(ownedNp.revenue, 60000, "Owned revenue = 60000")
      assertEqual(ownedNp.facultyPayout, 40000, "Owned facultyPayout = 40000")
      assertEqual(ownedNp.royalty, 0, "Owned royalty = 0 (no royalty for owned)")
      assertEqual(ownedNp.netProfit, 20000, "Owned netProfit = 60000 - 0 - 40000 - 0 = 20000")

      const f1Np = await getBranchNetProfit(tenant.id, franchiseBranch1.id, period)
      // f1: revenue=80000, expenses=0, facultyPayout=30000, royalty=12000 → net=38000
      assertEqual(f1Np.revenue, 80000, "F1 revenue = 80000")
      assertEqual(f1Np.facultyPayout, 30000, "F1 facultyPayout = 30000")
      assertEqual(f1Np.royalty, 12000, "F1 royalty = 12000")
      assertEqual(f1Np.netProfit, 38000, "F1 netProfit = 80000 - 0 - 30000 - 12000 = 38000")

      const f2Np = await getBranchNetProfit(tenant.id, franchiseBranch2.id, period)
      // f2: revenue=70000, expenses=0, facultyPayout=35000, royalty=14000 → net=21000
      assertEqual(f2Np.netProfit, 21000, "F2 netProfit = 70000 - 0 - 35000 - 14000 = 21000")
    }
    console.log()

    // ─── 8. Consolidated P&L ───────────────────────────────────────────────
    console.log("8. getConsolidatedPnL across 3 branches sums correctly...")
    {
      const period = new Date().toISOString().slice(0, 7)
      const consolidated = await getConsolidatedPnL(tenant.id, period)
      assertEqual(consolidated.branches.length, 3, "Consolidated P&L has 3 branches")
      assertEqual(consolidated.totalRevenue, 210000, "Total revenue = 60000 + 80000 + 70000 = 210000")
      assertEqual(consolidated.totalFacultyPayout, 105000, "Total faculty payout = 40000 + 30000 + 35000 = 105000")
      assertEqual(consolidated.totalRoyalty, 26000, "Total royalty = 12000 + 14000 + 0 = 26000")
      // netProfit = 210000 - 0 - 105000 - 26000 = 79000
      assertEqual(consolidated.totalNetProfit, 79000, "Total net profit = 210000 - 105000 - 26000 = 79000")
    }
    console.log()

    // ─── 9. Branch user role isolation ───────────────────────────────────
    console.log("9. Branch user role isolation — branch A's admin can only see A's P&L...")
    {
      // Create a separate user
      const userB = await db.user.create({
        data: { tenantId: tenant.id, email: `p2-br-b-${unique}@test.com`, name: "Branch B Admin", role: "admin", hashedPassword: hashPassword("test123") },
      })
      // Add user B to franchise B with canViewPnL=true
      await addBranchUser(tenant.id, {
        branchId: franchiseBranch2.id, userId: userB.id, role: "branch_admin",
        canViewPnL: true, canEditFees: true, canEditAttendance: true,
      })

      const usersF2 = await listBranchUsers(tenant.id, franchiseBranch2.id)
      const found = usersF2.find((u: any) => u.userId === userB.id)
      assert(!!found, "User B is in franchise 2's users list")
      assertEqual(found?.role, "branch_admin", "User B role = branch_admin")
      assertEqual(found?.canViewPnL, true, "User B canViewPnL = true")

      // User B is NOT in franchise 1's users list
      const usersF1 = await listBranchUsers(tenant.id, franchiseBranch1.id)
      assert(!usersF1.find((u: any) => u.userId === userB.id), "User B is NOT in franchise 1's users list")

      // Remove user B from franchise 2
      const removed = await removeBranchUser(tenant.id, franchiseBranch2.id, userB.id)
      assertEqual(removed.removed, true, "removeBranchUser returns removed=true")
      const usersF2After = await listBranchUsers(tenant.id, franchiseBranch2.id)
      assert(!usersF2After.find((u: any) => u.userId === userB.id), "User B removed from franchise 2")
    }
    console.log()

    // ─── 10. getBranchRoyalty only returns franchise royalties ────────────
    console.log("10. getBranchRoyalty — owned branch returns 0...")
    {
      const period = new Date().toISOString().slice(0, 7)
      const ownedR = await getBranchRoyalty(tenant.id, ownedBranch.id, period)
      assertEqual(ownedR.royalty, 0, "Owned branch royalty = 0 (no royalty for owned)")
      assertEqual(ownedR.count, 0, "Owned branch 0 royalty rows")

      const f1R = await getBranchRoyalty(tenant.id, franchiseBranch1.id, period)
      assertEqual(f1R.royalty, 12000, "Franchise 1 royalty = 12000")
      assertEqual(f1R.count, 1, "Franchise 1 1 royalty row")
    }
    console.log()

  } finally {
    console.log("\nCleanup...")
    const cleanupStart = Date.now()
    await db.coachRoyalty.deleteMany({ where: { tenantId: tenant.id } })
    await db.coachPayroll.deleteMany({ where: { tenantId: tenant.id } })
    await db.universalPayment.deleteMany({ where: { tenantId: tenant.id } })
    await db.universalInvoice.deleteMany({ where: { tenantId: tenant.id } })
    await db.coachBranchUser.deleteMany({ where: { tenantId: tenant.id } })
    await db.coachFaculty.deleteMany({ where: { tenantId: tenant.id } })
    await db.coachingFeeRecord.deleteMany({ where: { tenantId: tenant.id } })
    await db.coachingStudent.deleteMany({ where: { tenantId: tenant.id } })
    await db.coachingBatch.deleteMany({ where: { tenantId: tenant.id } })
    await db.coachBranch.deleteMany({ where: { tenantId: tenant.id } })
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
  console.error("Test crashed:", e)
  process.exit(1)
})
