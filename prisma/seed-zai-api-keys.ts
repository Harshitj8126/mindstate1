import { db } from "../src/lib/db"
import { provisionKey } from "../src/lib/admin/zai-key-service"

const PLAN_LIMITS: Record<string, { perMin: number; perHour: number; perDay: number; monthlyCapPaise: number }> = {
  student: { perMin: 10, perHour: 100, perDay: 500, monthlyCapPaise: 10000 },
  starter: { perMin: 30, perHour: 500, perDay: 5000, monthlyCapPaise: 50000 },
  growth: { perMin: 60, perHour: 1000, perDay: 20000, monthlyCapPaise: 200000 },
  professional: { perMin: 60, perHour: 2000, perDay: 50000, monthlyCapPaise: 500000 },
  business: { perMin: 60, perHour: 5000, perDay: 200000, monthlyCapPaise: 2000000 },
}

async function main() {
  console.log("=== ZAI API Key Migration ===\n")
  const tenants = await db.tenant.findMany({ where: { status: { in: ["active", "trialing"] } }, select: { id: true, name: true, planTier: true } })
  console.log(`Found ${tenants.length} active/trialing tenants`)

  let provisioned = 0, skipped = 0
  for (const tenant of tenants) {
    const existing = await db.zaiApiKey.findFirst({ where: { tenantId: tenant.id, status: "active" } })
    if (existing) { skipped++; continue }

    const limits = PLAN_LIMITS[tenant.planTier] || PLAN_LIMITS.growth
    await provisionKey(tenant.id, {
      name: "Primary",
      rateLimitPerMin: limits.perMin,
      rateLimitPerHour: limits.perHour,
      rateLimitPerDay: limits.perDay,
      monthlySpendCapPaise: limits.monthlyCapPaise,
    })
    provisioned++
    console.log(`  ✓ ${tenant.name} (${tenant.planTier}): provisioned with ${limits.perMin}/min, ₹${limits.monthlyCapPaise / 100}/month cap`)
  }

  console.log(`\nDone. Provisioned: ${provisioned}, Skipped (already have key): ${skipped}`)
}

main().catch(e => { console.error(e); process.exit(1) })
