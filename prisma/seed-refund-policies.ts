// prisma/seed-refund-policies.ts
//
// Migration script — seeds default refund policies for all existing tenants.
// Also sets sellingPrice = price (backward compat) + computes discountPct/Amount
// for existing AssetListings.
//
// Idempotent — running twice doesn't duplicate (seedDefaultPoliciesForTenant checks existing).
//
// Run: bun run db:seed:refund-policies

import { db } from "../src/lib/db"
import { seedDefaultPoliciesForTenant } from "../src/lib/refund-policy-service"

async function run() {
  console.log("=== Seeding Refund Policies for Existing Tenants ===\n")

  const tenants = await db.tenant.findMany({
    select: { id: true, name: true, businessType: true },
  })
  console.log(`Found ${tenants.length} tenants\n`)

  let seeded = 0
  let skipped = 0

  for (const t of tenants) {
    try {
      const before = await db.refundPolicy.count({ where: { tenantId: t.id } })
      if (before > 0) { skipped++; continue }
      await seedDefaultPoliciesForTenant(t.id, t.businessType)
      const after = await db.refundPolicy.count({ where: { tenantId: t.id } })
      console.log(`✓ ${t.name} (${t.businessType}): ${after} policies seeded`)
      seeded++
    } catch (e: any) {
      console.error(`✗ ${t.name}: ${e.message}`)
    }
  }

  // Also backfill sellingPrice = price for all listings
  console.log("\n=== Backfilling sellingPrice for existing listings ===\n")
  const listings = await db.assetListing.findMany({
    where: { sellingPrice: 0 },
    select: { id: true, price: true, mrp: true },
  })
  let backfilled = 0
  for (const l of listings) {
    const sellingPrice = l.price
    const discountPct = l.mrp && l.mrp > sellingPrice ? ((l.mrp - sellingPrice) / l.mrp) * 100 : null
    const discountAmount = l.mrp && l.mrp > sellingPrice ? l.mrp - sellingPrice : null
    await db.assetListing.update({
      where: { id: l.id },
      data: { sellingPrice, discountPct, discountAmount },
    })
    backfilled++
  }
  console.log(`✓ Backfilled ${backfilled} listings with sellingPrice = price`)

  console.log(`\n=== Done. Seeded: ${seeded}, Skipped (already have): ${skipped} ===`)
  process.exit(0)
}

run().catch((e) => {
  console.error("Migration failed:", e)
  process.exit(1)
})
