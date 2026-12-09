// scheme-eligibility-service.ts — Government scheme eligibility checker.
// MSME ERP Phase 3.

import { db } from "../db"

const SCHEME_LINKS: Record<string, string> = {
  PMEGP: "https://kviconline.gov.in/pmegp/",
  CLCSS: "https://dcmsme.gov.in/schemes/CLCSS.htm",
  CGTMSE: "https://cgtmse.in/",
  STANDUP: "https://www.standupmitra.in/",
  TUFS: "https://www.tuftscheme.org/",
  MUDRA: "https://www.mudra.org.in/",
  ASPIRE: "https://aspire.msme.gov.in/",
  INNOVATIVE: "https://innovative.msme.gov.in/",
}

export async function takeFinancialSnapshot(tenantId: string) {
  const udyam = await db.msmeUdyamProfile.findUnique({ where: { tenantId } })
  const activity = await db.msmeActivityProfile.findUnique({ where: { tenantId } })
  if (!udyam && !activity) throw new Error("No Udyam or activity profile found")

  const profile = udyam || activity!
  const fy = `${new Date().getFullYear()}-${String(new Date().getFullYear() + 1).slice(-2)}`
  const classification = profile.classification || "micro"

  return db.msmeFinancialSnapshot.create({
    data: {
      tenantId, fy,
      turnoverCr: (udyam as any)?.turnoverCr || ((activity as any)?.turnoverInr || 0) / 1_00_00_000,
      investmentCr: (udyam as any)?.investmentCr || ((activity as any)?.investmentInr || 0) / 1_00_00_000,
      employmentCount: profile.employmentCount,
      sectorCode: (udyam as any)?.sectorCode || (activity as any)?.nicCode || null,
      classification,
      profitMarginPct: null,
      gstRegistered: true,
      udyamRegistered: !!udyam,
      womenOwned: (activity as any)?.womenOwned || false,
      scStOwner: (activity as any)?.scStOwner || false,
    },
  })
}

export async function checkAllSchemes(tenantId: string) {
  const snapshot = await takeFinancialSnapshot(tenantId)
  const activity = await db.msmeActivityProfile.findUnique({ where: { tenantId } })
  const results: any[] = []

  for (const [code, name] of [
    ["PMEGP", "Prime Minister's Employment Generation Programme"],
    ["CLCSS", "Credit Linked Capital Subsidy Scheme"],
    ["CGTMSE", "Credit Guarantee Fund Trust"],
    ["STANDUP", "Stand-Up India"],
    ["TUFS", "Technology Upgradation Fund Scheme"],
    ["MUDRA", "PM MUDRA Yojana"],
    ["ASPIRE", "ASPIRE Scheme"],
    ["INNOVATIVE", "MSME Innovative Scheme"],
  ] as [string, string][]) {
    const r = checkScheme(snapshot, code, name, activity)
    results.push(r)
    await db.msmeSchemeEligibility.create({ data: { ...r, tenantId, snapshotId: snapshot.id } })
  }
  results.sort((a, b) => b.eligibilityScore - a.eligibilityScore)
  return results
}

function checkScheme(snapshot: any, code: string, name: string, activity: any) {
  let score = 0, matched: string[] = [], missing: string[] = []

  switch (code) {
    case "PMEGP":
      if (snapshot.classification === "micro") { score += 30; matched.push("micro enterprise") }
      if (activity?.primaryActivityType === "manufacturing") { score += 20; matched.push("manufacturing") }
      if (snapshot.investmentCr <= 0.5) { score += 20; matched.push("investment ≤ ₹50L") } else { missing.push("investment ≤ ₹50L") }
      score += 15; matched.push("new enterprise eligible")
      if (snapshot.womenOwned || snapshot.scStOwner) { score += 15; matched.push("women/SC/ST owned") }
      missing.push("project cost ≤ ₹50L (manufacturing) / ₹20L (services)")
      break
    case "CLCSS":
      if (["micro", "small"].includes(snapshot.classification)) { score += 30; matched.push("micro/small enterprise") }
      if (activity?.primaryActivityType === "manufacturing") { score += 25; matched.push("manufacturing") }
      score += 20; matched.push("technology upgrade eligible")
      if (snapshot.investmentCr <= 1) { score += 10; matched.push("investment ≤ ₹1cr") }
      missing.push("term loan from bank required")
      break
    case "CGTMSE":
      score += 50; matched.push("MSME eligible", "collateral-free up to ₹5cr")
      if (["micro", "small"].includes(snapshot.classification)) { score += 20; matched.push("micro/small") }
      score += 15; matched.push("loan up to ₹10cr (from Apr 2025)")
      break
    case "STANDUP":
      if (snapshot.womenOwned || snapshot.scStOwner) { score += 50; matched.push("women/SC/ST entrepreneur") }
      else { missing.push("SC/ST or women entrepreneur required"); score += 10 }
      if (snapshot.classification !== "medium") { score += 15; matched.push("non-medium") }
      missing.push("greenfield project required", "loan ₹10L-1cr")
      break
    case "TUFS":
      if (activity?.primaryActivityType === "manufacturing" && activity?.subTypes?.includes("textile")) { score += 60; matched.push("textile sector") }
      else { missing.push("textile sector only"); score += 5 }
      if (["micro", "small", "medium"].includes(snapshot.classification)) { score += 15; matched.push("MSME") }
      missing.push("technology upgrade investment required")
      break
    case "MUDRA":
      score += 40; matched.push("non-corporate, non-farm eligible")
      if (snapshot.classification === "micro") { score += 20; matched.push("micro enterprise") }
      score += 15; matched.push("Shishu (≤₹50K) / Kishore (₹50K-5L) / Tarun (₹5L-10L)")
      missing.push("valid business plan")
      break
    case "ASPIRE":
      score += 30; matched.push("incubation + accelerator eligible")
      if (["micro", "small"].includes(snapshot.classification)) { score += 20; matched.push("micro/small") }
      missing.push("innovative idea required")
      break
    case "INNOVATIVE":
      score += 25; matched.push("IP protection grant (₹1L)")
      if (["micro", "small"].includes(snapshot.classification)) { score += 20; matched.push("micro/small") }
      missing.push("design/R&D project required")
      break
  }

  return {
    schemeCode: code, schemeName: name,
    eligibilityScore: Math.min(100, score),
    matchedCriteria: JSON.stringify(matched),
    missingCriteria: JSON.stringify(missing),
    suggestedAction: score >= 60 ? `Apply now at ${SCHEME_LINKS[code]}` : score >= 30 ? "Partially eligible — review missing criteria" : "Not eligible — review criteria",
    applyLink: SCHEME_LINKS[code] || null,
  }
}

export async function getEligibilityList(tenantId: string) {
  return db.msmeSchemeEligibility.findMany({ where: { tenantId }, orderBy: { eligibilityScore: "desc" } })
}
