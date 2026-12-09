// tests/auto-service-erp.test.ts
//
// Auto Service ERP Phase 1 — full test suite covering service packages,
// bookings, technicians, spare parts, reminders, estimates, bays, loyalty,
// job cards (extended), and reports.
//
// Run via: `bun tests/auto-service-erp.test.ts`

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
  console.log("=== Auto Service ERP Phase 1 — full test suite ===\n")

  // ─── Step 0: seed tenant ──────────────────────────────────────────────
  console.log("Step 0: seed auto_service tenant...")
  const tenant = await db.tenant.create({
    data: {
      name: `Auto Test ${Date.now()}`,
      businessType: "auto_service",
      planTier: "growth",
      status: "active",
      profileComplete: true,
    },
  })
  const user = await db.user.create({
    data: { tenantId: tenant.id, email: `auto-${Date.now()}@test.com`, name: "Auto Owner", role: "owner", hashedPassword: "$2a$10$dummy" },
  })
  console.log(`  Seeded auto_service tenant ${tenant.id}\n`)

  // ─── Step 1: Service Package CRUD ─────────────────────────────────────
  console.log("Step 1: Service Package CRUD...")
  let packageId: string
  {
    const { createServicePackage, listServicePackages, getServicePackage, updateServicePackage, deleteServicePackage } = await import("../src/lib/auto-erp/auto-service")

    const pkg = await createServicePackage(tenant.id, {
      name: "Periodic Service Basic",
      category: "periodic",
      description: "Oil change + filter + general check",
      vehicleType: "four_wheeler",
      basePrice: 1999,
      estimatedHours: 2,
      includesParts: [{ partName: "Oil Filter", qty: 1, unitPrice: 350 }],
      includesLabor: [{ description: "Labor", laborCost: 800 }],
      warrantyDays: 30,
    })
    packageId = pkg.id
    assert(!!pkg.id, "Package created")
    assertEqual(pkg.basePrice, 1999, "Base price = 1999")
    assertEqual(pkg.warrantyDays, 30, "Warranty days = 30")
    assertEqual(pkg.isActive, true, "Package isActive default = true")

    // List with filter
    const list = await listServicePackages(tenant.id, { category: "periodic" })
    assert(list.total >= 1, "List returns ≥1 package")
    assert(list.packages.some((p) => p.id === packageId), "Created package is in list")

    // Get single
    const got = await getServicePackage(tenant.id, packageId)
    assert(!!got, "Got package by id")
    assertEqual(got!.name, "Periodic Service Basic", "Got package name correct")

    // Update
    const updated = await updateServicePackage(tenant.id, packageId, { basePrice: 2499, warrantyDays: 60 })
    assertEqual(updated.basePrice, 2499, "Updated basePrice = 2499")
    assertEqual(updated.warrantyDays, 60, "Updated warrantyDays = 60")

    // Delete (soft)
    const deleted = await deleteServicePackage(tenant.id, packageId)
    assertEqual(deleted.isActive, false, "Deleted package isActive = false")
    // List with default filter (isActive=true) should not include deleted
    const listAfter = await listServicePackages(tenant.id, {})
    assert(!listAfter.packages.some((p) => p.id === packageId), "Deleted package not in active list")
  }
  console.log()

  // ─── Step 2: Vehicle Booking flow ─────────────────────────────────────
  console.log("Step 2: Vehicle Booking (create → confirm → start → complete)...")
  let vehicleId: string
  let bookingId: string
  let jobCardIdFromBooking: string
  {
    const { createBooking, confirmBooking, startService, completeBooking, getAvailableSlots, listBookings, getBooking } = await import("../src/lib/auto-erp/auto-service")

    // Seed a vehicle first
    const vehicle = await db.autoVehicle.create({
      data: {
        tenantId: tenant.id,
        regNumber: `MH12AB${Math.floor(Math.random() * 9999)}`,
        make: "Maruti Suzuki",
        model: "Swift",
        ownerName: "Rahul Sharma",
        ownerPhone: "9876543210",
        fuelType: "petrol",
        odometer: 25000,
      },
    })
    vehicleId = vehicle.id

    // Available slots for today
    const slots = await getAvailableSlots(tenant.id, new Date())
    assert(Array.isArray(slots), "Available slots is array")
    assert(slots.length > 0, "At least one slot available for today")

    // Create booking
    const booking = await createBooking(tenant.id, {
      vehicleId,
      customerName: "Rahul Sharma",
      customerPhone: "9876543210",
      serviceType: "periodic",
      scheduledDate: new Date().toISOString(),
      scheduledSlot: slots[0],
      notes: "Customer requested morning slot",
    })
    bookingId = booking.id
    assert(!!booking.id, "Booking created")
    assertEqual(booking.status, "booked", "Booking status = booked")

    // Confirm
    const confirmed = await confirmBooking(tenant.id, bookingId)
    assertEqual(confirmed.status, "confirmed", "Booking status = confirmed")

    // Start service → creates a job card
    const started = await startService(tenant.id, bookingId, "BAY-01")
    assertEqual(started.booking.status, "in_bay", "After start: booking status = in_bay")
    assertEqual(started.booking.bayNumber, "BAY-01", "Bay number set to BAY-01")
    assert(!!started.jobCard.id, "Job card created from booking")
    assertEqual(started.jobCard.status, "in-progress", "Job card status = in-progress")
    assert(!!started.booking.jobCardId, "Booking has jobCardId linked")
    jobCardIdFromBooking = started.jobCard.id

    // Complete
    const completed = await completeBooking(tenant.id, bookingId)
    assertEqual(completed.status, "completed", "Booking status = completed")

    // List bookings
    const list = await listBookings(tenant.id, { status: "completed" })
    assert(list.total >= 1, "List returns ≥1 completed booking")

    // Get booking
    const got = await getBooking(tenant.id, bookingId)
    assertEqual(got!.status, "completed", "Get booking returns completed status")
  }
  console.log()

  // ─── Step 3: Job Card + add work item + add part (deduct stock) ──────
  console.log("Step 3: Job card + work items + parts (with stock deduction)...")
  let partId: string
  let jobCardIdForParts: string
  {
    const { createPart, addWorkItem, addPartUsed, calculateTotal, getPart } = await import("../src/lib/auto-erp/auto-service")

    // Create spare part with stock = 10
    const part = await createPart(tenant.id, {
      name: "Brake Pad Set",
      partNumber: "BP-001",
      category: "brake",
      brand: "Bosch",
      unitPrice: 1200,
      costPrice: 800,
      stockQuantity: 10,
      reorderLevel: 3,
    })
    partId = part.id
    assertEqual(part.stockQuantity, 10, "Part stock = 10")

    // Create a fresh job card for this step
    const { createJobCard } = await import("../src/lib/auto-erp/auto-service")
    const jobCard = await createJobCard(tenant.id, {
      vehicleId,
      serviceType: "repair",
      complaints: "Brake noise",
      priority: "high",
    })
    jobCardIdForParts = jobCard.id
    assert(!!jobCard.id, "Job card created for parts test")
    assertEqual(jobCard.status, "pending", "Job card status = pending")

    // Add work item
    const afterWork = await addWorkItem(tenant.id, jobCard.id, {
      description: "Brake pad replacement",
      laborCost: 500,
      partsCost: 1200,
    })
    assertEqual(afterWork.laborCharge, 500, "After addWorkItem: laborCharge = 500")
    assertEqual(afterWork.partsTotal, 1200, "After addWorkItem: partsTotal = 1200 (from partsCost)")
    assertEqual(afterWork.totalAmount, 1700, "After addWorkItem: totalAmount = 1700")

    // Add part (deducts stock)
    const afterPart = await addPartUsed(tenant.id, jobCard.id, partId, 2)
    assertEqual(afterPart.partsTotal, 1200 + 2 * 1200, "After addPartUsed: partsTotal += 2400")
    const partAfter = await getPart(tenant.id, partId)
    assertEqual(partAfter!.stockQuantity, 8, "Part stock reduced from 10 to 8")

    // Calculate total (recalc from JSON)
    const recalced = await calculateTotal(tenant.id, jobCard.id)
    assert(recalced.totalAmount > 0, "After calculateTotal: totalAmount > 0")
    assert(recalced.grandTotal >= recalced.totalAmount, "grandTotal >= totalAmount (includes GST)")
  }
  console.log()

  // ─── Step 4: Job Card completion → service record + vehicle update ────
  console.log("Step 4: Job card completion → service record + vehicle update...")
  {
    const { createJobCard, completeJobCard, getJobCard } = await import("../src/lib/auto-erp/auto-service")

    const jobCard = await createJobCard(tenant.id, {
      vehicleId,
      serviceType: "periodic",
      complaints: "Routine service",
      workDone: [{ description: "Oil change", laborCost: 300, partsCost: 600 }],
      partsUsed: [{ partName: "Engine Oil", qty: 1, unitPrice: 600, total: 600 }],
      laborCharge: 300,
      partsTotal: 600,
    })

    const beforeVehicle = await db.autoVehicle.findUnique({ where: { id: vehicleId } })
    assert(!beforeVehicle!.lastServiceDate, "Before completion: vehicle lastServiceDate is null")

    const completed = await completeJobCard(tenant.id, jobCard.id)
    assertEqual(completed.status, "completed", "After completeJobCard: status = completed")
    assert(!!completed.completedAt, "After completeJobCard: completedAt is set")

    // Service record should have been created
    const serviceRecord = await db.autoServiceRecord.findFirst({
      where: { jobCardId: jobCard.id, tenantId: tenant.id },
    })
    assert(!!serviceRecord, "Service record created")
    assertEqual(serviceRecord!.serviceType, "periodic", "Service record type = periodic")

    // Vehicle should have lastServiceDate + nextServiceDue
    const afterVehicle = await db.autoVehicle.findUnique({ where: { id: vehicleId } })
    assert(!!afterVehicle!.lastServiceDate, "After completion: vehicle lastServiceDate is set")
    assert(!!afterVehicle!.nextServiceDue, "After completion: vehicle nextServiceDue is set")

    // Trying to complete again should throw
    let threw = false
    try { await completeJobCard(tenant.id, jobCard.id) } catch { threw = true }
    assert(threw, "Completing an already-completed job card throws")

    // getJobCard returns the completed card with vehicle
    const got = await getJobCard(tenant.id, jobCard.id)
    assertEqual(got!.status, "completed", "getJobCard returns completed")
  }
  console.log()

  // ─── Step 5: Job card delivery → UniversalInvoice creation ─────────────
  console.log("Step 5: Job card delivery → UniversalInvoice creation...")
  {
    const { createJobCard, completeJobCard, deliverVehicle, addWorkItem, calculateTotal } = await import("../src/lib/auto-erp/auto-service")

    const jobCard = await createJobCard(tenant.id, {
      vehicleId,
      serviceType: "custom",
      complaints: "AC not cooling",
    })
    await addWorkItem(tenant.id, jobCard.id, { description: "AC gas refill", laborCost: 800, partsCost: 0 })
    await calculateTotal(tenant.id, jobCard.id)
    await completeJobCard(tenant.id, jobCard.id)

    const result = await deliverVehicle(tenant.id, jobCard.id, "upi")
    assertEqual(result.jobCard.status, "delivered", "After deliver: job card status = delivered")
    assertEqual(result.jobCard.paymentStatus, "paid", "After deliver: payment status = paid")
    assertEqual(result.jobCard.paymentMode, "upi", "Payment mode = upi")
    assert(!!result.invoice.id, "UniversalInvoice created")
    assert(!!result.invoice.invoiceNumber, "Invoice has number")
    assert(result.invoice.grandTotal > 0, "Invoice grandTotal > 0")
    assert(!!result.jobCard.universalInvoiceId, "Job card linked to invoice id")

    // Verify the invoice has line items
    const items = await db.universalInvoiceItem.findMany({ where: { invoiceId: result.invoice.id } })
    assert(items.length >= 1, "Invoice has ≥1 line item")
  }
  console.log()

  // ─── Step 6: Estimate creation → approval → conversion to job card ────
  console.log("Step 6: Estimate flow (create → approve → convert)...")
  {
    const { createEstimate, listEstimates, getEstimate, approveEstimate, rejectEstimate, convertEstimateToJobCard } = await import("../src/lib/auto-erp/auto-service")

    const est = await createEstimate(tenant.id, {
      vehicleId,
      customerName: "Rahul Sharma",
      customerPhone: "9876543210",
      complaints: ["Clutch slipping", "Gear hard to shift"],
      diagnosis: "Clutch plate worn",
      items: [
        { type: "part", name: "Clutch Plate", qty: 1, unitPrice: 3500, total: 3500 },
        { type: "labor", name: "Clutch replacement", qty: 1, unitPrice: 1500, total: 1500 },
      ],
      validUntil: new Date(Date.now() + 7 * 86400000).toISOString(),
    })
    assert(!!est.id, "Estimate created")
    assert(!!est.estimateNumber.startsWith("EST/"), "Estimate number starts with EST/")
    assertEqual(est.status, "draft", "Estimate status = draft")
    assertEqual(est.laborTotal, 1500, "Labor total = 1500")
    assertEqual(est.partsTotal, 3500, "Parts total = 3500")
    assert(est.grandTotal > 5000, "Grand total includes GST > 5000")

    // List
    const list = await listEstimates(tenant.id, { status: "draft" })
    assert(list.total >= 1, "List returns ≥1 draft estimate")

    // Get single
    const got = await getEstimate(tenant.id, est.id)
    assertEqual(got!.estimateNumber, est.estimateNumber, "getEstimate returns same number")

    // Reject → should fail conversion
    const rejected = await rejectEstimate(tenant.id, est.id)
    assertEqual(rejected.status, "rejected", "After reject: status = rejected")
    let threw = false
    try { await convertEstimateToJobCard(tenant.id, est.id) } catch { threw = true }
    assert(threw, "Cannot convert rejected estimate without re-approval")

    // Re-approve → convert
    const approved = await approveEstimate(tenant.id, est.id)
    assertEqual(approved.status, "approved", "After approve: status = approved")

    const converted = await convertEstimateToJobCard(tenant.id, est.id)
    assert(!!converted.jobCard.id, "Conversion creates a job card")
    assertEqual(converted.estimate.status, "converted", "Estimate status = converted")
    assertEqual(converted.estimate.jobCardId, converted.jobCard.id, "Estimate linked to job card")
    assertEqual(converted.jobCard.status, "pending", "New job card status = pending")
    assert(converted.jobCard.estimateAmount === est.grandTotal || converted.jobCard.estimateAmount === est.grandTotal, "Job card estimateAmount set")
  }
  console.log()

  // ─── Step 7: Technician CRUD + assignment + workload ─────────────────
  console.log("Step 7: Technician CRUD + assignment + workload...")
  let technicianId: string
  {
    const { createTechnician, listTechnicians, getTechnician, updateTechnician, deleteTechnician, assignTechnicianToJob, getTechnicianWorkload } = await import("../src/lib/auto-erp/auto-service")

    const tech = await createTechnician(tenant.id, {
      name: "Ravi Kumar",
      phone: "9876500000",
      specialization: "engine",
      currentBay: "BAY-02",
    })
    technicianId = tech.id
    assert(!!tech.id, "Technician created")
    assertEqual(tech.isActive, true, "Technician isActive default = true")
    assertEqual(tech.totalJobs, 0, "Technician totalJobs default = 0")

    // List
    const list = await listTechnicians(tenant.id, { specialization: "engine" })
    assert(list.total >= 1, "List returns ≥1 engine specialist")

    // Get single
    const got = await getTechnician(tenant.id, technicianId)
    assertEqual(got!.name, "Ravi Kumar", "Got technician name")

    // Update
    const updated = await updateTechnician(tenant.id, technicianId, { rating: 4.5 })
    assertEqual(updated.rating, 4.5, "Updated rating = 4.5")

    // Create a fresh job card and assign technician
    const { createJobCard } = await import("../src/lib/auto-erp/auto-service")
    const jobCard = await createJobCard(tenant.id, {
      vehicleId,
      serviceType: "repair",
      complaints: "Engine noise",
    })
    const assigned = await assignTechnicianToJob(tenant.id, jobCard.id, technicianId)
    assert(!!assigned.jobCard.assignedTech, "Job card has assignedTech")
    assertEqual(assigned.jobCard.assignedTech, "Ravi Kumar", "Assigned tech name = Ravi Kumar")
    assertEqual(assigned.technician.totalJobs, 1, "Technician totalJobs incremented to 1")

    // Workload
    const workload = await getTechnicianWorkload(tenant.id, technicianId)
    assert(workload.activeJobs >= 1, "Technician has ≥1 active job")
    assert(workload.totalAssigned >= 1, "Technician total assigned ≥ 1")

    // Delete (soft)
    const deleted = await deleteTechnician(tenant.id, technicianId)
    assertEqual(deleted.isActive, false, "Deleted technician isActive = false")
  }
  console.log()

  // ─── Step 8: Spare Parts CRUD + stock deduction + low-stock ───────────
  console.log("Step 8: Spare Parts CRUD + stock deduction + low-stock...")
  {
    const { createPart, listParts, getPart, updatePart, deletePart, deductPartsFromStock, restockPart, getLowStockParts } = await import("../src/lib/auto-erp/auto-service")

    // Create low-stock part (stock=2, reorderLevel=5)
    const low = await createPart(tenant.id, {
      name: "Oil Filter",
      partNumber: "OF-001",
      category: "filter",
      unitPrice: 350,
      stockQuantity: 2,
      reorderLevel: 5,
    })
    // Create well-stocked part
    const ok = await createPart(tenant.id, {
      name: "Air Filter",
      partNumber: "AF-001",
      category: "filter",
      unitPrice: 250,
      stockQuantity: 50,
      reorderLevel: 5,
    })
    assertEqual(low.stockQuantity, 2, "Low-stock part has stock=2")

    // List
    const list = await listParts(tenant.id, { category: "filter" })
    assert(list.total >= 2, "List returns ≥2 filter parts")

    // Get single
    const got = await getPart(tenant.id, low.id)
    assertEqual(got!.name, "Oil Filter", "Got part name")

    // Update
    const updated = await updatePart(tenant.id, low.id, { unitPrice: 400 })
    assertEqual(updated.unitPrice, 400, "Updated unitPrice = 400")

    // Deduct stock
    const deducted = await deductPartsFromStock(tenant.id, [
      { partId: ok.id, qty: 5 },
      { partId: low.id, qty: 1 },
    ])
    assertEqual(deducted.length, 2, "Deduct returns 2 results")
    const okAfter = await getPart(tenant.id, ok.id)
    assertEqual(okAfter!.stockQuantity, 45, "Well-stocked part reduced from 50 to 45")
    const lowAfter = await getPart(tenant.id, low.id)
    assertEqual(lowAfter!.stockQuantity, 1, "Low-stock part reduced from 2 to 1")

    // Deduct more than available should throw
    let threw = false
    try { await deductPartsFromStock(tenant.id, [{ partId: low.id, qty: 100 }]) } catch { threw = true }
    assert(threw, "Deducting more than available throws")

    // Restock
    const restocked = await restockPart(tenant.id, low.id, 10)
    assertEqual(restocked.stockQuantity, 11, "After restock: stock = 11")

    // Low-stock report
    const lowStockList = await getLowStockParts(tenant.id)
    // low part now has stock=11 (> reorderLevel=5), so it shouldn't be in lowStock list
    // ok part has stock=45 (> reorderLevel=5), shouldn't be either
    // But we still have the brake pad part from Step 3 — depends on its stock level.
    // Just verify it returns an array
    assert(Array.isArray(lowStockList), "Low stock report returns array")

    // Delete (soft)
    const deleted = await deletePart(tenant.id, low.id)
    assertEqual(deleted.isActive, false, "Deleted part isActive = false")
  }
  console.log()

  // ─── Step 9: Reminder generation + sending ────────────────────────────
  console.log("Step 9: Reminders (generate + send)...")
  {
    const { generateReminders, listReminders, sendReminder, sendPendingReminders } = await import("../src/lib/auto-erp/auto-service")

    // Seed a vehicle with nextServiceDue in 10 days
    const v = await db.autoVehicle.create({
      data: {
        tenantId: tenant.id,
        regNumber: `MH11CD${Math.floor(Math.random() * 9999)}`,
        make: "Hyundai",
        model: "i20",
        ownerName: "Amit Patel",
        ownerPhone: "9000000001",
        nextServiceDue: new Date(Date.now() + 10 * 86400000),
        insuranceExpiry: new Date(Date.now() + 15 * 86400000),
      },
    })

    const result = await generateReminders(tenant.id)
    assert(result.generated >= 1, "Generated ≥1 reminder")
    assertEqual(result.reminders.length, result.generated, "Reminders array matches generated count")

    // List pending
    const list = await listReminders(tenant.id, { status: "pending" })
    assert(list.total >= 1, "List returns ≥1 pending reminder")

    // Send a single reminder
    if (list.reminders[0]) {
      const sent = await sendReminder(tenant.id, list.reminders[0].id)
      assertEqual(sent.status, "sent", "After sendReminder: status = sent")
      assert(!!sent.sentAt, "After sendReminder: sentAt is set")
    }

    // Send all pending
    const pendingBefore = await listReminders(tenant.id, { status: "pending" })
    const batch = await sendPendingReminders(tenant.id)
    assert(batch.sentCount >= 1, "sendPendingReminders sent ≥1")
    const pendingAfter = await listReminders(tenant.id, { status: "pending" })
    assert(pendingAfter.total < pendingBefore.total, "Pending count decreased after batch send")

    // Cleanup
    await db.autoVehicle.delete({ where: { id: v.id } })
  }
  console.log()

  // ─── Step 10: Bay management (assign/release) ─────────────────────────
  console.log("Step 10: Bay management (assign/release)...")
  {
    const { createBay, listBays, updateBay, deleteBay, assignJobToBay, releaseBay } = await import("../src/lib/auto-erp/auto-service")

    const bay = await createBay(tenant.id, { bayNumber: "BAY-10", bayType: "four_wheeler" })
    assert(!!bay.id, "Bay created")
    assertEqual(bay.isActive, true, "Bay isActive = true")
    assertEqual(bay.bayType, "four_wheeler", "Bay type = four_wheeler")

    // List
    const list = await listBays(tenant.id)
    assert(list.some((b) => b.id === bay.id), "Created bay is in list")

    // Update
    const updated = await updateBay(tenant.id, bay.id, { bayType: "heavy" })
    assertEqual(updated.bayType, "heavy", "Updated bayType = heavy")

    // Create a job card and assign to bay
    const { createJobCard } = await import("../src/lib/auto-erp/auto-service")
    const jc = await createJobCard(tenant.id, {
      vehicleId,
      serviceType: "periodic",
      complaints: "Test for bay",
    })
    const assigned = await assignJobToBay(tenant.id, bay.id, jc.id)
    assert(!!assigned.currentJobCardId, "Bay has currentJobCardId set")
    assertEqual(assigned.currentJobCardId, jc.id, "currentJobCardId matches")

    // Job card should have bayNumber
    const jcAfter = await db.autoJobCard.findUnique({ where: { id: jc.id } })
    assertEqual(jcAfter!.bayNumber, "BAY-10", "Job card bayNumber = BAY-10")

    // Release
    const released = await releaseBay(tenant.id, bay.id)
    assertEqual(released.currentJobCardId, null, "After release: currentJobCardId = null")
    const jcAfterRelease = await db.autoJobCard.findUnique({ where: { id: jc.id } })
    assertEqual(jcAfterRelease!.bayNumber, null, "After release: job card bayNumber = null")

    // Duplicate bay number should throw
    let threw = false
    try { await createBay(tenant.id, { bayNumber: "BAY-10" }) } catch { threw = true }
    assert(threw, "Duplicate bay number throws")

    // Delete (soft)
    const deleted = await deleteBay(tenant.id, bay.id)
    assertEqual(deleted.isActive, false, "Deleted bay isActive = false")
  }
  console.log()

  // ─── Step 11: Loyalty card: earn points + check free service eligibility ─
  console.log("Step 11: Loyalty (earn points + free service eligibility)...")
  {
    const { getOrCreateLoyaltyCard, earnPoints, redeemFreeService, checkFreeServiceEligibility, getLoyaltyStats } = await import("../src/lib/auto-erp/auto-service")

    // Create card
    const card = await getOrCreateLoyaltyCard(tenant.id, "9000000100", "Amit Patel")
    assert(!!card.id, "Loyalty card created")
    assertEqual(card.tier, "bronze", "Initial tier = bronze")
    assertEqual(card.pointsBalance, 0, "Initial points = 0")

    // Calling again returns same card
    const same = await getOrCreateLoyaltyCard(tenant.id, "9000000100")
    assertEqual(same.id, card.id, "getOrCreate returns same card on second call")

    // Earn points: ₹5000 = 50 points; first earn → tier still bronze (under 20k)
    const after1 = await earnPoints(tenant.id, "9000000100", 5000)
    assertEqual(after1.pointsBalance, 50, "After ₹5000 earn: 50 points")
    assertEqual(after1.totalServices, 1, "After 1st earn: totalServices = 1")
    assertEqual(after1.tier, "bronze", "After ₹5000: still bronze")
    assertEqual(after1.freeServicesEarned, 0, "After 1st earn: freeServicesEarned = 0 (need 5)")

    // Earn again — second service
    const after2 = await earnPoints(tenant.id, "9000000100", 3000)
    assertEqual(after2.totalServices, 2, "After 2nd earn: totalServices = 2")

    // Continue earning until 5 services — should unlock 1 free service
    let last
    for (let i = 0; i < 3; i++) {
      last = await earnPoints(tenant.id, "9000000100", 1000)
    }
    assertEqual(last!.totalServices, 5, "After 5 earns: totalServices = 5")
    assertEqual(last!.freeServicesEarned, 1, "After 5 earns: freeServicesEarned = 1")

    // Check eligibility
    const eligibility = await checkFreeServiceEligibility(tenant.id, "9000000100")
    assertEqual(eligibility.eligible, true, "Eligible for free service after 5 paid")
    assertEqual(eligibility.freeServicesAvailable, 1, "1 free service available")

    // Redeem
    const redeemed = await redeemFreeService(tenant.id, "9000000100")
    assertEqual(redeemed.freeServicesUsed, 1, "After redeem: freeServicesUsed = 1")

    // Try redeeming again — should fail (no more available)
    let threw = false
    try { await redeemFreeService(tenant.id, "9000000100") } catch { threw = true }
    assert(threw, "Redeeming without available free service throws")

    // Big spend to upgrade tier — ₹25000 total = silver tier
    const bigSpend = await earnPoints(tenant.id, "9000000100", 25000)
    assert(bigSpend.tier === "silver" || bigSpend.tier === "gold", "After ₹25000+ spend: tier upgraded")

    // Stats
    const stats = await getLoyaltyStats(tenant.id)
    assert(stats.totalCards >= 1, "Stats: total cards ≥1")
    assert(typeof stats.tierDistribution === "object", "Stats: tierDistribution is an object")
  }
  console.log()

  // ─── Step 12: Reports: dashboard stats + revenue ───────────────────────
  console.log("Step 12: Reports (dashboard + revenue)...")
  {
    const { getDashboardStats, getRevenueReport, getDueServicesReport } = await import("../src/lib/auto-erp/auto-service")

    const dashboard = await getDashboardStats(tenant.id)
    assert(typeof dashboard.summary.totalVehicles === "number", "Dashboard: totalVehicles is number")
    assert(typeof dashboard.summary.todayBookings === "number", "Dashboard: todayBookings is number")
    assert(typeof dashboard.summary.pendingJobs === "number", "Dashboard: pendingJobs is number")
    assert(dashboard.summary.totalVehicles >= 1, "Dashboard: totalVehicles ≥1")
    assert(typeof dashboard.summary.lowStockCount === "number", "Dashboard: lowStockCount is number")
    assert(typeof dashboard.summary.activeBays === "number", "Dashboard: activeBays is number")

    // Revenue report for current month
    const now = new Date()
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1)
    const monthEnd = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59)
    const revenue = await getRevenueReport(tenant.id, { from: monthStart.toISOString(), to: monthEnd.toISOString() })
    assert(typeof revenue.totals.jobCount === "number", "Revenue: jobCount is number")
    assert(typeof revenue.totals.grandTotal === "number", "Revenue: grandTotal is number")
    assert(revenue.totals.jobCount >= 0, "Revenue: jobCount ≥0")
    assert(Array.isArray(revenue.byServiceType), "Revenue: byServiceType is array")
    assert(Array.isArray(revenue.topVehicles), "Revenue: topVehicles is array")

    // Due services
    const due = await getDueServicesReport(tenant.id)
    assert(typeof due.totalDue === "number", "Due: totalDue is number")
    assert(Array.isArray(due.vehicles), "Due: vehicles is array")
    assert(!!due.asOf, "Due: asOf timestamp set")
  }
  console.log()

  // ─── Step 13: Vehicle history (timeline) ──────────────────────────────
  console.log("Step 13: Vehicle history (timeline)...")
  {
    const { getVehicleHistory } = await import("../src/lib/auto-erp/auto-service")

    const history = await getVehicleHistory(tenant.id, vehicleId)
    assert(!!history.vehicle, "History: vehicle object present")
    assert(typeof history.summary.totalJobCards === "number", "History: totalJobCards is number")
    assert(history.summary.totalJobCards >= 1, "History: totalJobCards ≥1 (from earlier steps)")
    assert(Array.isArray(history.timeline), "History: timeline is array")
    assert(history.timeline.length >= 1, "History: timeline has ≥1 entries")
    // Timeline should be sorted desc by date
    if (history.timeline.length >= 2) {
      const first = new Date(history.timeline[0].date).getTime()
      const second = new Date(history.timeline[1].date).getTime()
      assert(first >= second, "Timeline is sorted desc by date")
    }
  }
  console.log()

  // ─── Step 14: End-to-end: booking → estimate → approve → job card → parts → completion → delivery → invoice ──
  console.log("Step 14: End-to-end flow...")
  {
    const {
      getAvailableSlots, createBooking, confirmBooking, startService,
      createEstimate, approveEstimate, convertEstimateToJobCard,
      addWorkItem, addPartUsed, calculateTotal, completeJobCard, deliverVehicle,
      getJobCard,
    } = await import("../src/lib/auto-erp/auto-service")

    // Seed a fresh vehicle for this E2E
    const v = await db.autoVehicle.create({
      data: {
        tenantId: tenant.id,
        regNumber: `DL10XY${Math.floor(Math.random() * 9999)}`,
        make: "Tata",
        model: "Nexon",
        ownerName: "Priya Singh",
        ownerPhone: "9000000200",
        odometer: 15000,
      },
    })

    // 1. Booking
    const slots = await getAvailableSlots(tenant.id, new Date())
    const booking = await createBooking(tenant.id, {
      vehicleId: v.id,
      customerName: "Priya Singh",
      customerPhone: "9000000200",
      serviceType: "periodic",
      scheduledDate: new Date().toISOString(),
      scheduledSlot: slots[0],
    })
    assertEqual(booking.status, "booked", "E2E: booking created")

    // 2. Confirm + start service
    await confirmBooking(tenant.id, booking.id)
    const started = await startService(tenant.id, booking.id, "BAY-E2E")
    assertEqual(started.booking.status, "in_bay", "E2E: booking in_bay")

    // 3. Create an estimate separately and convert to a new job card
    const est = await createEstimate(tenant.id, {
      vehicleId: v.id,
      customerName: "Priya Singh",
      customerPhone: "9000000200",
      complaints: ["General service"],
      items: [
        { type: "labor", name: "Periodic service", qty: 1, unitPrice: 1200, total: 1200 },
      ],
    })
    await approveEstimate(tenant.id, est.id)
    const converted = await convertEstimateToJobCard(tenant.id, est.id)
    assertEqual(converted.estimate.status, "converted", "E2E: estimate converted")

    // 4. Add work + part to the converted job card
    // Seed a part for this test
    const part = await db.autoSparePart.create({
      data: {
        tenantId: tenant.id,
        name: "Coolant",
        category: "coolant",
        unitPrice: 450,
        stockQuantity: 20,
        reorderLevel: 3,
        gstRate: 28,
        isActive: true,
      },
    })
    await addWorkItem(tenant.id, converted.jobCard.id, { description: "Full inspection", laborCost: 500 })
    const afterPart = await addPartUsed(tenant.id, converted.jobCard.id, part.id, 2)
    assert(afterPart.partsTotal > 0, "E2E: partsTotal > 0 after addPartUsed")

    // 5. Calculate + complete + deliver
    await calculateTotal(tenant.id, converted.jobCard.id)
    const completed = await completeJobCard(tenant.id, converted.jobCard.id)
    assertEqual(completed.status, "completed", "E2E: job card completed")

    const delivered = await deliverVehicle(tenant.id, converted.jobCard.id, "cash")
    assertEqual(delivered.jobCard.status, "delivered", "E2E: job card delivered")
    assertEqual(delivered.jobCard.paymentStatus, "paid", "E2E: payment status = paid")
    assert(!!delivered.invoice.id, "E2E: invoice created")
    assert(!!delivered.jobCard.invoiceNumber, "E2E: invoice number set on job card")

    // 6. Verify loyalty card was awarded (deliverVehicle auto-calls earnPoints)
    const loyalty = await db.autoLoyaltyCard.findUnique({
      where: { tenantId_customerPhone: { tenantId: tenant.id, customerPhone: "9000000200" } },
    })
    assert(!!loyalty, "E2E: loyalty card auto-created on delivery")
    assert(loyalty!.totalServices >= 1, "E2E: loyalty totalServices ≥1")
    assert(loyalty!.totalSpent > 0, "E2E: loyalty totalSpent > 0")

    // 7. Get job card and verify it's fully linked
    const final = await getJobCard(tenant.id, converted.jobCard.id)
    assertEqual(final!.status, "delivered", "E2E: final job card status = delivered")
    assert(!!final!.universalInvoiceId, "E2E: final job card has universalInvoiceId")

    await db.autoVehicle.delete({ where: { id: v.id } })
  }
  console.log()

  // ─── Step 15: Cancellation / no-show flow ──────────────────────────────
  console.log("Step 15: Cancellation + no-show flow...")
  {
    const { createBooking, cancelBooking, markNoShow, getBooking } = await import("../src/lib/auto-erp/auto-service")

    // Seed a fresh vehicle
    const v = await db.autoVehicle.create({
      data: {
        tenantId: tenant.id,
        regNumber: `KA05MN${Math.floor(Math.random() * 9999)}`,
        make: "Honda",
        model: "City",
        ownerName: "Suresh Reddy",
        ownerPhone: "9000000300",
      },
    })

    // Booking for cancel
    const b1 = await createBooking(tenant.id, {
      vehicleId: v.id,
      customerName: "Suresh Reddy",
      customerPhone: "9000000300",
      serviceType: "periodic",
      scheduledDate: new Date(Date.now() + 86400000).toISOString(),
      scheduledSlot: "09:00-11:00",
    })
    const cancelled = await cancelBooking(tenant.id, b1.id, "Customer unavailable")
    assertEqual(cancelled.status, "cancelled", "After cancel: status = cancelled")
    assert(cancelled.notes!.includes("Cancelled: Customer unavailable"), "Cancellation reason stored in notes")

    // Cannot cancel an already-cancelled booking
    let threw = false
    try { await cancelBooking(tenant.id, b1.id, "again") } catch { threw = true }
    assert(threw, "Cancelling an already-cancelled booking throws")

    // Booking for no-show
    const b2 = await createBooking(tenant.id, {
      vehicleId: v.id,
      customerName: "Suresh Reddy",
      customerPhone: "9000000300",
      serviceType: "repair",
      scheduledDate: new Date(Date.now() + 2 * 86400000).toISOString(),
      scheduledSlot: "14:00-16:00",
    })
    const noShow = await markNoShow(tenant.id, b2.id)
    assertEqual(noShow.status, "no_show", "After markNoShow: status = no_show")

    // Cannot mark no-show on already no_show booking
    threw = false
    try { await markNoShow(tenant.id, b2.id) } catch { threw = true }
    assert(threw, "Marking no-show on already no_show booking throws")

    // Get booking verifies
    const got = await getBooking(tenant.id, b1.id)
    assertEqual(got!.status, "cancelled", "getBooking returns cancelled status")

    await db.autoVehicle.delete({ where: { id: v.id } })
  }
  console.log()

  // ─── Cleanup ────────────────────────────────────────────────────────────
  console.log("Cleanup...")
  // Clean all auto-related rows for this tenant, then the tenant + user.
  await db.autoServiceReminder.deleteMany({ where: { tenantId: tenant.id } })
  await db.autoServiceBooking.deleteMany({ where: { tenantId: tenant.id } })
  await db.autoServiceEstimate.deleteMany({ where: { tenantId: tenant.id } })
  await db.autoBay.deleteMany({ where: { tenantId: tenant.id } })
  await db.autoTechnician.deleteMany({ where: { tenantId: tenant.id } })
  await db.autoSparePart.deleteMany({ where: { tenantId: tenant.id } })
  await db.autoLoyaltyCard.deleteMany({ where: { tenantId: tenant.id } })
  await db.autoServicePackage.deleteMany({ where: { tenantId: tenant.id } })
  // Delete job cards + their invoices + service records + vehicles
  const jobCards = await db.autoJobCard.findMany({ where: { tenantId: tenant.id }, select: { id: true, universalInvoiceId: true } })
  for (const jc of jobCards) {
    if (jc.universalInvoiceId) {
      await db.universalInvoiceItem.deleteMany({ where: { invoiceId: jc.universalInvoiceId } })
      await db.universalInvoiceTax.deleteMany({ where: { invoiceId: jc.universalInvoiceId } })
      await db.universalPayment.deleteMany({ where: { invoiceId: jc.universalInvoiceId } })
      await db.universalInvoice.deleteMany({ where: { id: jc.universalInvoiceId } })
    }
  }
  await db.autoServiceRecord.deleteMany({ where: { tenantId: tenant.id } })
  await db.autoJobCard.deleteMany({ where: { tenantId: tenant.id } })
  await db.autoVehicle.deleteMany({ where: { tenantId: tenant.id } })
  await db.user.deleteMany({ where: { tenantId: tenant.id } })
  await db.tenant.deleteMany({ where: { id: tenant.id } })
  console.log("  Cleanup complete.\n")

  console.log("=== Auto Service ERP Phase 1 — full test suite complete ===")
  console.log(`\nTotal: ${passed} passed, ${failed} failed`)
  process.exit(failed > 0 ? 1 : 0)
}

run().catch((err) => {
  console.error("FATAL:", err)
  process.exit(1)
})
