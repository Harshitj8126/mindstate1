// tests/phase2-pharmacy-growth.test.ts
//
// Phase 2 Pharmacy ERP — Growth: Customer Intelligence + Differentiation test.
// Tests: generic substitution, drug interactions, allergy checking, chronic
// patient enrollment, refill reminders, loyalty, delivery (Schedule X gating,
// Schedule H pharmacist approval).
//
// Run via: `bun tests/phase2-pharmacy-growth.test.ts`

import { db } from "../src/lib/db"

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
  console.log("=== Phase 2: Pharmacy ERP — Growth test ===\n")

  // ─── Step 0: seed test data ──────────────────────────────────────────
  console.log("Step 0: seed test data...")
  const tenant = await db.tenant.create({
    data: {
      name: `Pharmacy Growth ${Date.now()}`,
      businessType: "medical_store",
      planTier: "professional",
      status: "active",
      profileComplete: true,
    },
  })
  const user = await db.user.create({
    data: { tenantId: tenant.id, email: `growth-${Date.now()}@test.com`, name: "Growth Owner", role: "owner", hashedPassword: "$2a$10$dummy" },
  })
  console.log(`  Seeded tenant ${tenant.id}\n`)

  // ─── Step 1: Generic substitution ────────────────────────────────────────
  console.log("Step 1: Generic substitution...")
  {
    const { suggestGenericSubstitute } = await import("../src/lib/pharmacy-erp/substitution-service")

    // Create a branded drug (MRP ₹100) + a generic equivalent (MRP ₹35).
    const generic = await db.medDrug.create({
      data: { tenantId: tenant.id, name: "Paracetamol 500mg (Generic)", price: 35, schedule: "OTC", gstRate: 12, mrp: 35 },
    })
    const branded = await db.medDrug.create({
      data: { tenantId: tenant.id, name: "Crocin 500mg", price: 100, schedule: "OTC", gstRate: 12, mrp: 100, genericEquivalentId: generic.id },
    })

    const result = await suggestGenericSubstitute(branded.id)
    assert(!!result, "Generic substitute found")
    assertEqual(result?.brandedDrugName, "Crocin 500mg", "Branded drug name matches")
    assertEqual(result?.genericDrugName, "Paracetamol 500mg (Generic)", "Generic drug name matches")
    assertEqual(result?.brandedMrp, 100, "Branded MRP = ₹100")
    assertEqual(result?.genericMrp, 35, "Generic MRP = ₹35")
    assertEqual(result?.savings, 65, "Savings = ₹65")
    assertEqual(result?.savingsPercent, 65, "Savings percent = 65%")

    // Test a drug with NO generic equivalent.
    const noGeneric = await db.medDrug.create({ data: { tenantId: tenant.id, name: "No Generic Drug", price: 50, schedule: "OTC", gstRate: 12 } })
    const noResult = await suggestGenericSubstitute(noGeneric.id)
    assertEqual(noResult, null, "No generic equivalent → returns null")

    // Cleanup.
    await db.medDrug.deleteMany({ where: { id: { in: [branded.id, generic.id, noGeneric.id] } } })
  }
  console.log()

  // ─── Step 2: Drug interaction ────────────────────────────────────────────
  console.log("Step 2: Drug interaction checking...")
  {
    const { loadInteractionDB, checkDrugInteractions } = await import("../src/lib/pharmacy-erp/interaction-service")

    // Load the interaction DB.
    await loadInteractionDB()

    // Create drugs.
    const warfarin = await db.medDrug.create({ data: { tenantId: tenant.id, name: "Warfarin 5mg", genericName: "warfarin", price: 50, schedule: "H", requiresPrescription: true, gstRate: 12 } })
    const aspirin = await db.medDrug.create({ data: { tenantId: tenant.id, name: "Aspirin 75mg", genericName: "aspirin", price: 10, schedule: "OTC", gstRate: 12 } })

    // Check interactions between warfarin + aspirin.
    const interactions = await checkDrugInteractions([warfarin.id, aspirin.id], [])
    assert(interactions.length > 0, `Interactions found between warfarin + aspirin (got ${interactions.length})`)
    const warfarinAspirin = interactions.find((i: any) =>
      (i.drugAGenericName.toLowerCase() === "warfarin" && i.drugBGenericName.toLowerCase() === "aspirin") ||
      (i.drugAGenericName.toLowerCase() === "aspirin" && i.drugBGenericName.toLowerCase() === "warfarin")
    )
    assert(!!warfarinAspirin, "Warfarin + Aspirin interaction found")
    assertEqual(warfarinAspirin?.severity, "major", "Interaction severity = major")

    // Test with no interactions.
    const paracetamol = await db.medDrug.create({ data: { tenantId: tenant.id, name: "Paracetamol 500mg", genericName: "paracetamol", price: 25, schedule: "OTC", gstRate: 12 } })
    const noInteractions = await checkDrugInteractions([paracetamol.id], [])
    assertEqual(noInteractions.length, 0, "Paracetamol alone → no interactions")

    // Cleanup.
    await db.medDrug.deleteMany({ where: { id: { in: [warfarin.id, aspirin.id, paracetamol.id] } } })
  }
  console.log()

  // ─── Step 3: Allergy check ────────────────────────────────────────────────
  console.log("Step 3: Allergy checking...")
  {
    const { checkAllergies } = await import("../src/lib/pharmacy-erp/interaction-service")

    // Amoxicillin is a penicillin-class drug — should match "penicillin" allergy.
    const allergies = await checkAllergies(["amoxicillin"], ["penicillin"])
    assert(allergies.length > 0, `Allergy warning found for amoxicillin/penicillin (got ${allergies.length})`)
    assertEqual(allergies[0].interactionType, "drug_allergy", "Allergy type = drug_allergy")

    // Test with a drug that doesn't match any allergy.
    const safe = await checkAllergies(["paracetamol"], ["penicillin"])
    assertEqual(safe.length, 0, "Paracetamol vs penicillin allergy → no warning")
  }
  console.log()

  // ─── Step 4: Chronic patient enrollment ────────────────────────────────
  console.log("Step 4: Chronic patient enrollment...")
  {
    const { enrollChronicPatient, getDueRefills } = await import("../src/lib/pharmacy-erp/chronic-patient-service")

    // Create a Contact + a prescription with refillFrequency=30.
    const contact = await db.contact.create({
      data: { customerIdentifierHash: `chronic-${Date.now()}`, tenantId: tenant.id, name: "Chronic Test Patient", phone: "9999999999" },
    })
    const prescription = await db.medPrescription.create({
      data: { tenantId: tenant.id, patientName: "Chronic Test", patientPhone: "9999999999", medications: "[]", status: "verified", prescriptionDate: new Date(), validUntil: new Date(Date.now() + 365 * 86400000), refillFrequency: 30 },
    })

    // Enroll the patient.
    const patient = await enrollChronicPatient(tenant.id, { customerId: contact.id, condition: "diabetes", prescriptionId: prescription.id })
    assert(!!patient.id, "Chronic patient enrolled")
    assert(!!patient.nextRefillDate, "nextRefillDate is set")
    const daysToRefill = Math.round((patient.nextRefillDate!.getTime() - Date.now()) / 86400000)
    assert(daysToRefill >= 29 && daysToRefill <= 31, `nextRefillDate is ~30 days from now (got ${daysToRefill} days)`)

    // Set nextRefillDate to now+2 days and check getDueRefills.
    await db.medChronicPatient.update({ where: { id: patient.id }, data: { nextRefillDate: new Date(Date.now() + 2 * 86400000) } })
    const dueRefills = await getDueRefills(tenant.id)
    const found = dueRefills.find((r: any) => r.id === patient.id)
    assert(!!found, "Patient with nextRefillDate in 2 days appears in due refills list")

    // Cleanup.
    await db.medChronicPatient.delete({ where: { id: patient.id } })
    await db.medPrescription.delete({ where: { id: prescription.id } })
    await db.contact.delete({ where: { id: contact.id } })
  }
  console.log()

  // ─── Step 5: Loyalty (senior citizen) ──────────────────────────────────
  console.log("Step 5: Loyalty — senior citizen enrollment...")
  {
    const { enrollLoyaltyCard } = await import("../src/lib/pharmacy-erp/loyalty-service")

    // Create a Contact.
    const contact = await db.contact.create({
      data: { customerIdentifierHash: `loyalty-${Date.now()}`, tenantId: tenant.id, name: "Senior Citizen Test", phone: "9999999999" },
    })

    // Enroll as senior citizen (DOB = 1955-01-01, age=71).
    const card = await enrollLoyaltyCard(tenant.id, { customerId: contact.id, cardType: "senior_citizen", dateOfBirth: new Date("1955-01-01").toISOString() })
    assert(!!card.id, "Loyalty card created")
    assertEqual(card.cardType, "senior_citizen", "Card type = senior_citizen")
    assertEqual(card.discountPercent, 10, "Senior citizen (age 71) gets 10% discount")

    // Test with a younger person (DOB = 1995, age ~30).
    const youngContact = await db.contact.create({
      data: { customerIdentifierHash: `young-${Date.now()}`, tenantId: tenant.id, name: "Young Test", phone: "9999999999" },
    })
    const youngCard = await enrollLoyaltyCard(tenant.id, { customerId: youngContact.id, cardType: "senior_citizen", dateOfBirth: new Date("1995-01-01").toISOString() })
    assertEqual(youngCard.discountPercent, 5, "Non-senior (age ~30) gets 5% discount (fallback)")

    // Cleanup.
    await db.medLoyaltyCard.deleteMany({ where: { customerId: { in: [contact.id, youngContact.id] } } })
    await db.contact.deleteMany({ where: { id: { in: [contact.id, youngContact.id] } } })
  }
  console.log()

  // ─── Step 6: Delivery — Schedule X gating ──────────────────────────────
  console.log("Step 6: Delivery — Schedule X drug gating...")
  {
    const { createDeliveryOrder } = await import("../src/lib/pharmacy-erp/delivery-service")

    // Create a Schedule X drug.
    const scheduleXDrug = await db.medDrug.create({ data: { tenantId: tenant.id, name: "Alprazolam 0.5mg", price: 50, schedule: "X", requiresPrescription: true, gstRate: 12 } })

    try {
      await createDeliveryOrder(tenant.id, {
        customerName: "Test Customer", customerPhone: "9999999999", customerAddress: "Test Address",
        items: [{ drugName: "Alprazolam 0.5mg", quantity: 10 }],
        totalAmount: 500,
      })
      assert(false, "Schedule X delivery should fail")
    } catch (err: any) {
      assert(/Schedule X/i.test(err.message), "Schedule X delivery blocked with 'Schedule X' in error message")
    }

    // Cleanup.
    await db.medDrug.delete({ where: { id: scheduleXDrug.id } })
  }
  console.log()

  // ─── Step 7: Delivery — Schedule H with prescription ──────────────────
  console.log("Step 7: Delivery — Schedule H with prescription (pharmacistApproval)...")
  {
    const { createDeliveryOrder } = await import("../src/lib/pharmacy-erp/delivery-service")

    // Create a Schedule H drug.
    const scheduleHDrug = await db.medDrug.create({ data: { tenantId: tenant.id, name: "Azithromycin 500mg", price: 80, schedule: "H", requiresPrescription: true, gstRate: 12 } })

    // Create a prescription.
    const prescription = await db.medPrescription.create({
      data: { tenantId: tenant.id, patientName: "Delivery Test", patientPhone: "9999999999", medications: "[]", status: "verified", prescriptionDate: new Date(), validUntil: new Date(Date.now() + 30 * 86400000) },
    })

    // Create a delivery order WITH a prescription → pharmacistApproval required.
    const order = await createDeliveryOrder(tenant.id, {
      customerName: "Delivery Test", customerPhone: "9999999999", customerAddress: "Test Address",
      items: [{ drugName: "Azithromycin 500mg", quantity: 5 }],
      totalAmount: 400, prescriptionId: prescription.id,
    })
    assert(!!order.id, "Delivery order created with Schedule H drug + prescription")
    assertEqual(order.pharmacistApproval, false, "pharmacistApproval = false (must be approved before dispatch)")

    // Try to dispatch without pharmacist approval → should fail.
    const { dispatchDeliveryOrder, approveDeliveryOrder } = await import("../src/lib/pharmacy-erp/delivery-service")
    try {
      await dispatchDeliveryOrder(order.id, "porter")
      assert(false, "Dispatch should fail without pharmacist approval")
    } catch (err: any) {
      assert(/pharmacist/i.test(err.message), "Dispatch blocked with 'pharmacist' in error")
    }

    // Approve → then dispatch should work.
    await approveDeliveryOrder(order.id)
    const dispatched = await dispatchDeliveryOrder(order.id, "porter")
    assert(!!dispatched.trackingId, "Dispatch successful after pharmacist approval")
    assert(!!dispatched.trackingUrl, "Tracking URL returned")

    // Cleanup.
    await db.medDeliveryOrder.delete({ where: { id: order.id } })
    await db.medPrescription.delete({ where: { id: prescription.id } })
    await db.medDrug.delete({ where: { id: scheduleHDrug.id } })
  }
  console.log()

  // ─── Step 8: Loyalty — chronic patient card ──────────────────────────
  console.log("Step 8: Loyalty — chronic patient card (5% discount)...")
  {
    const { enrollLoyaltyCard, applyLoyaltyDiscount } = await import("../src/lib/pharmacy-erp/loyalty-service")

    const contact = await db.contact.create({
      data: { customerIdentifierHash: `chronic-loyalty-${Date.now()}`, tenantId: tenant.id, name: "Chronic Loyalty Test", phone: "9999999999" },
    })

    const card = await enrollLoyaltyCard(tenant.id, { customerId: contact.id, cardType: "chronic" })
    assertEqual(card.discountPercent, 5, "Chronic patient gets 5% discount")

    // Apply discount to a ₹1000 sale.
    const discount = await applyLoyaltyDiscount(tenant.id, contact.id, 1000)
    assertEqual(discount.discountAmount, 50, "₹1000 sale with 5% discount = ₹50 discount")

    // Cleanup.
    await db.medLoyaltyCard.deleteMany({ where: { customerId: contact.id } })
    await db.contact.delete({ where: { id: contact.id } })
  }
  console.log()

  // ─── Cleanup ────────────────────────────────────────────────────────────
  console.log("Cleanup...")
  {
    await db.medDrugInteraction.deleteMany({}).catch(() => {})
    await db.medPatientAllergy.deleteMany({ where: { tenantId: tenant.id } }).catch(() => {})
    await db.medChronicPatient.deleteMany({ where: { tenantId: tenant.id } }).catch(() => {})
    await db.medLoyaltyCard.deleteMany({ where: { tenantId: tenant.id } }).catch(() => {})
    await db.medDeliveryOrder.deleteMany({ where: { tenantId: tenant.id } }).catch(() => {})
    await db.medDrug.deleteMany({ where: { tenantId: tenant.id } }).catch(() => {})
    await db.medPrescription.deleteMany({ where: { tenantId: tenant.id } }).catch(() => {})
    await db.medRefill.deleteMany({ where: { tenantId: tenant.id } }).catch(() => {})
    await db.contact.deleteMany({ where: { tenantId: tenant.id } }).catch(() => {})
    await db.user.delete({ where: { id: user.id } }).catch(() => {})
    await db.tenant.delete({ where: { id: tenant.id } }).catch(() => {})
    console.log("  Cleanup complete.")
  }

  console.log(`\n=== Test summary: ${passed} passed, ${failed} failed ===`)
  await db.$disconnect()
  process.exit(failed === 0 ? 0 : 1)
}

run().catch((err) => { console.error("Test runner crashed:", err); process.exit(1) })
