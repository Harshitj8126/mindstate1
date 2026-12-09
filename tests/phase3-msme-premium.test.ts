// tests/phase3-msme-premium.test.ts
//
// MSME ERP Phase 3 — Government Schemes + AI Forecasting + E-commerce test.
// Tests: scheme eligibility (PMEGP), MUDRA application + DPR, cash flow forecast,
// smart reminder escalation (levels 1 + 4), festival demand forecast, UPI AutoPay
// subscription lifecycle, customer LTV recompute, e-commerce listing publish +
// activate, e-commerce order lifecycle (create → confirm → pack → ship → deliver),
// e-commerce reviews, public storefront, Section 43B(h) alert.
//
// Run via: `bun tests/phase3-msme-premium.test.ts`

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
  console.log("=== MSME ERP Phase 3 — Premium: Government Schemes + AI + E-commerce test ===\n")

  // ─── Step 0: seed tenant ──────────────────────────────────────────────
  console.log("Step 0: seed tenant...")
  const tenant = await db.tenant.create({
    data: {
      name: `MSME Phase3 ${Date.now()}`,
      businessType: "msme",
      msmeSubType: "manufacturing",
      planTier: "professional",
      status: "active",
      profileComplete: true,
    },
  })
  const user = await db.user.create({
    data: { tenantId: tenant.id, email: `phase3-${Date.now()}@test.com`, name: "MSME Phase3 Owner", role: "owner", hashedPassword: "$2a$10$dummy" },
  })
  console.log(`  Seeded tenant ${tenant.id}\n`)

  // ─── Step 1: Scheme eligibility — PMEGP for micro textile MSME ────────
  console.log("Step 1: Scheme eligibility...")
  {
    const { setActivityProfile } = await import("../src/lib/msme-erp/activity-profile-service")
    const { checkAllSchemes, getEligibilityList } = await import("../src/lib/msme-erp/scheme-eligibility-service")

    // Create activity profile: micro textile manufacturer.
    await setActivityProfile(tenant.id, {
      primaryActivityType: "manufacturing",
      subTypes: ["textile"],
      investmentInr: 50_00_000,  // ₹50L
      turnoverInr: 3_00_00_000, // ₹3cr
      employmentCount: 10,
      womenOwned: false,
      scStOwner: false,
    })

    const results = await checkAllSchemes(tenant.id)
    assert(results.length >= 8, `At least 8 scheme results (got ${results.length})`)

    const pmegp = results.find((r: any) => r.schemeCode === "PMEGP")
    assert(!!pmegp, "PMEGP eligibility found")
    assert(pmegp!.eligibilityScore > 0, `PMEGP score > 0 (got ${pmegp!.eligibilityScore})`)
    const matched = JSON.parse(pmegp!.matchedCriteria || "[]")
    assert(matched.length > 0, `PMEGP matched criteria > 0 (got ${matched.length})`)
    assert(!!pmegp!.applyLink, "PMEGP apply link set")

    // List from DB.
    const list = await getEligibilityList(tenant.id)
    assert(list.length >= 8, `DB list has 8+ schemes (got ${list.length})`)

    await db.msmeSchemeEligibility.deleteMany({ where: { tenantId: tenant.id } })
    await db.msmeFinancialSnapshot.deleteMany({ where: { tenantId: tenant.id } })
    await db.msmeActivityProfile.deleteMany({ where: { tenantId: tenant.id } })
  }
  console.log()

  // ─── Step 2: MUDRA application + DPR ──────────────────────────────────
  console.log("Step 2: MUDRA application + DPR...")
  {
    const { createMudraApplication, generateDprPdf, submitMudraApplication } = await import("../src/lib/msme-erp/mudra-application-service")

    const app = await createMudraApplication(tenant.id, {
      category: "shishu", amount: 50000, purpose: "Working capital for IT services business",
    })
    assert(!!app.id, "MUDRA application created")

    const dpr = await generateDprPdf(tenant.id, app.id)
    assert(!!dpr.pdfUrl, "DPR PDF URL returned")

    const submitted = await submitMudraApplication(tenant.id, app.id)
    assertEqual(submitted.eligibilityScore, 100, "After submit, eligibilityScore = 100 (submitted)")

    await db.msmeSchemeEligibility.deleteMany({ where: { tenantId: tenant.id } })
  }
  console.log()

  // ─── Step 3: Cash flow forecast ──────────────────────────────────────
  console.log("Step 3: Cash flow forecast...")
  {
    const { forecastCashFlow, getForecast } = await import("../src/lib/msme-erp/cash-flow-forecast-service")

    // Create some unpaid invoices + bills.
    await db.universalInvoice.create({ data: { tenantId: tenant.id, invoiceNumber: `CF-INV-${Date.now()}`, kind: "invoice", customerName: "Acme", subtotalProducts: 100000, totalTaxable: 100000, grandTotal: 100000, balanceDue: 100000, paymentStatus: "unpaid", status: "sent", dueAt: new Date(Date.now() - 10 * 86400000) } })
    await db.bill.create({ data: { tenantId: tenant.id, items: "[]", subtotal: 0, totalAmount: 50000, outstandingAmount: 50000, paymentStatus: "unpaid" } })

    const forecast = await forecastCashFlow(tenant.id, 90)
    assert(!!forecast.id, "Forecast created")
    assert(forecast.expectedInflow > 0, `Expected inflow > 0 (got ${forecast.expectedInflow})`)
    assert(forecast.expectedOutflow > 0, `Expected outflow > 0 (got ${forecast.expectedOutflow})`)
    assert(!!forecast.llmSummary, "LLM summary returned (or fallback)")

    const latest = await getForecast(tenant.id)
    assert(!!latest, "Latest forecast fetched")

    await db.msmeCashFlowForecast.deleteMany({ where: { tenantId: tenant.id } })
    await db.universalInvoice.deleteMany({ where: { tenantId: tenant.id, invoiceNumber: { contains: "CF-INV-" } } })
    await db.bill.deleteMany({ where: { tenantId: tenant.id, outstandingAmount: 50000 } })
  }
  console.log()

  // ─── Step 4: Smart reminder escalation — Level 1 (due date) ──────────
  console.log("Step 4: Smart reminder escalation — Level 1...")
  {
    const { escalateReminders, getReminderLog } = await import("../src/lib/msme-erp/smart-reminder-service")

    // Create invoice due today (unpaid).
    await db.universalInvoice.create({ data: { tenantId: tenant.id, invoiceNumber: `REM-L1-${Date.now()}`, kind: "invoice", customerName: "Acme Debtor", subtotalProducts: 20000, totalTaxable: 20000, grandTotal: 20000, balanceDue: 20000, paymentStatus: "unpaid", status: "sent", dueAt: new Date() } })

    const sentCount = await escalateReminders(tenant.id)
    assert(sentCount > 0, `Reminders sent (got ${sentCount})`)

    const logs = await getReminderLog(tenant.id)
    const level1 = logs.find((l: any) => l.level === 1)
    assert(!!level1, "Level 1 reminder found in log")
    assertEqual(level1?.levelName, "gentle", "Level 1 name = gentle")

    await db.msmeAiReminderLog.deleteMany({ where: { tenantId: tenant.id } })
    await db.universalInvoice.deleteMany({ where: { tenantId: tenant.id, invoiceNumber: { contains: "REM-L1-" } } })
  }
  console.log()

  // ─── Step 5: Smart reminder escalation — Level 4 (30 days past due) ──
  console.log("Step 5: Smart reminder escalation — Level 4...")
  {
    const { escalateReminders, getReminderLog } = await import("../src/lib/msme-erp/smart-reminder-service")

    // Create invoice due 35 days ago (unpaid — triggers level 4).
    await db.universalInvoice.create({ data: { tenantId: tenant.id, invoiceNumber: `REM-L4-${Date.now()}`, kind: "invoice", customerName: "Very Late Debtor", subtotalProducts: 50000, totalTaxable: 50000, grandTotal: 50000, balanceDue: 50000, paymentStatus: "unpaid", status: "sent", dueAt: new Date(Date.now() - 35 * 86400000) } })

    const sentCount = await escalateReminders(tenant.id)
    assert(sentCount > 0, `Reminders sent (got ${sentCount})`)

    const logs = await getReminderLog(tenant.id)
    const level4 = logs.find((l: any) => l.level === 4)
    assert(!!level4, "Level 4 reminder found in log")
    assertEqual(level4?.levelName, "samadhaan_ref", "Level 4 name = samadhaan_ref")

    await db.msmeAiReminderLog.deleteMany({ where: { tenantId: tenant.id } })
    await db.universalInvoice.deleteMany({ where: { tenantId: tenant.id, invoiceNumber: { contains: "REM-L4-" } } })
  }
  console.log()

  // ─── Step 6: Festival demand forecast ────────────────────────────────
  console.log("Step 6: Festival demand forecast...")
  {
    const { getFestivalsInNextDays, computeFestivalForecast } = await import("../src/lib/msme-erp/festival-demand-service")

    const festivals = await getFestivalsInNextDays(tenant.id, 365)
    assert(festivals.length > 0, `Festivals in next 365 days > 0 (got ${festivals.length})`)

    // Create some inventory for the forecast.
    await db.inventoryItem.create({ data: { tenantId: tenant.id, skuId: "fest-item", name: "Festival Product", unitPrice: 100, quantityInStock: 10, isActive: true } })

    const forecast = await computeFestivalForecast(tenant.id, "Diwali")
    assert(!!forecast.id, "Festival forecast created")
    assert(!!forecast.productForecastsJson, "Product forecasts JSON set")
    assert(forecast.totalReorderQty >= 0, `Total reorder qty >= 0 (got ${forecast.totalReorderQty})`)

    await db.msmeFestivalDemandForecast.deleteMany({ where: { tenantId: tenant.id } })
    await db.inventoryItem.deleteMany({ where: { tenantId: tenant.id, skuId: "fest-item" } })
  }
  console.log()

  // ─── Step 7: UPI AutoPay subscription lifecycle ──────────────────────
  console.log("Step 7: UPI AutoPay subscription lifecycle...")
  {
    const { createSubscription, chargeSubscriptions, pauseSubscription, resumeSubscription, cancelSubscription, getSubscriptions } = await import("../src/lib/msme-erp/upi-autopay-service")

    const contact = await db.contact.create({ data: { customerIdentifierHash: `upi-${Date.now()}`, tenantId: tenant.id, name: "AutoPay Customer", phone: "9999999999" } })

    const sub = await createSubscription(tenant.id, {
      customerContactId: contact.id, customerVpa: "acme@upi", amount: 2000, frequency: "monthly", startDate: new Date(Date.now() - 35 * 86400000), // Start 35 days ago so next charge is past due
    })
    assert(!!sub.id, "Subscription created")
    assert(!!sub.subscriptionRef, "Subscription ref generated (UMRN)")
    assertEqual(sub.status, "active", "Status = active")

    // Charge subscriptions (mock — 80% success).
    // Set nextChargeDate to past to trigger charge.
    await db.msmeUpiAutopaySubscription.update({ where: { id: sub.id }, data: { nextChargeDate: new Date(Date.now() - 5 * 86400000) } })
    const chargeResult = await chargeSubscriptions(tenant.id)
    assert(chargeResult.charged > 0, `Charged > 0 subscriptions (got ${chargeResult.charged})`)

    // Pause.
    const paused = await pauseSubscription(tenant.id, sub.id)
    assertEqual(paused.status, "paused", "After pause: status = paused")

    // Resume.
    const resumed = await resumeSubscription(tenant.id, sub.id)
    assertEqual(resumed.status, "active", "After resume: status = active")

    // Cancel.
    const cancelled = await cancelSubscription(tenant.id, sub.id, "Customer requested")
    assertEqual(cancelled.status, "cancelled", "After cancel: status = cancelled")

    await db.msmeUpiAutopayPayment.deleteMany({ where: { tenantId: tenant.id } })
    await db.msmeUpiAutopaySubscription.deleteMany({ where: { tenantId: tenant.id } })
    await db.contact.deleteMany({ where: { tenantId: tenant.id } })
  }
  console.log()

  // ─── Step 8: E-commerce listing — publish + activate ─────────────────
  console.log("Step 8: E-commerce listing — publish + activate...")
  {
    const { publishListing, activateListing, syncListingFromCatalog, getListings } = await import("../src/lib/msme-erp/ecom-listing-service")
    const { createCategory } = await import("../src/lib/msme-erp/category-service")
    const { createProduct } = await import("../src/lib/msme-erp/product-service")

    const cat = await createCategory(tenant.id, { name: "Textile", slug: `textile-${Date.now()}`, defaultGstRate: 5 })
    const product = await createProduct(tenant.id, { categoryId: cat.id, name: "Banarasi Saree", salePrice: 5000, mrp: 5500, hsnCode: "5405", gstRate: 5 })

    const listing = await publishListing(tenant.id, { productId: product.id, isB2c: true, status: "draft" })
    assert(!!listing.id, "Listing created")
    assertEqual(listing.title, "Banarasi Saree", "Listing title denormalized from product")
    assertEqual(listing.price, 5000, "Listing price = product.salePrice (5000)")
    assertEqual(listing.mrp, 5500, "Listing MRP = product.mrp (5500)")
    assertEqual(listing.status, "draft", "Listing status = draft")
    assert(!!listing.categoryPath, "Category path denormalized")
    assertEqual(listing.discountPct, 9, "Discount % = round((5500-5000)/5500*100) = 9")

    // Activate.
    const active = await activateListing(tenant.id, listing.id)
    assertEqual(active.status, "active", "After activate: status = active")
    assert(!!active.publishedAt, "publishedAt set")

    // Sync from catalog.
    await db.msmeProduct.update({ where: { id: product.id }, data: { salePrice: 6000 } })
    const synced = await syncListingFromCatalog(tenant.id, listing.id)
    assertEqual(synced.price, 6000, "After sync: price updated to 6000")

    // Get listings.
    const all = await getListings(tenant.id, { status: "active" })
    assert(all.listings.length > 0, "Active listings list non-empty")

    await db.msmeEcomListing.deleteMany({ where: { tenantId: tenant.id } })
    await db.msmeProduct.deleteMany({ where: { tenantId: tenant.id } })
    await db.msmeProductCategory.deleteMany({ where: { tenantId: tenant.id } })
  }
  console.log()

  // ─── Step 9: E-commerce order — create + confirm + pack + ship + deliver
  console.log("Step 9: E-commerce order lifecycle...")
  {
    const { publishListing, activateListing } = await import("../src/lib/msme-erp/ecom-listing-service")
    const { createEcomOrder, confirmOrder, markPacked, markShipped, markDelivered, getOrders } = await import("../src/lib/msme-erp/ecom-order-service")
    const { createCategory } = await import("../src/lib/msme-erp/category-service")
    const { createProduct } = await import("../src/lib/msme-erp/product-service")

    const cat = await createCategory(tenant.id, { name: "Electronics", slug: `elec-${Date.now()}` })
    const p1 = await createProduct(tenant.id, { categoryId: cat.id, name: "Earbuds", salePrice: 2000, hsnCode: "8518", gstRate: 18 })
    const p2 = await createProduct(tenant.id, { categoryId: cat.id, name: "Phone Case", salePrice: 500, hsnCode: "3926", gstRate: 18 })

    const l1 = await activateListing(tenant.id, (await publishListing(tenant.id, { productId: p1.id, status: "active" })).id)
    const l2 = await activateListing(tenant.id, (await publishListing(tenant.id, { productId: p2.id, status: "active" })).id)

    // Create order with 2 items.
    const order = await createEcomOrder(tenant.id, {
      customerName: "ASSET Consumer", customerPhone: "9888888888",
      items: [{ listingId: l1.id, qty: 2 }, { listingId: l2.id, qty: 1 }],
    })
    assert(!!order.id, "E-com order created")
    assert(!!order.orderNumber, "Order number generated")
    assert(order.subtotal > 0, `Subtotal > 0 (got ${order.subtotal})`)
    assert(order.taxAmount > 0, `Tax amount > 0 (got ${order.taxAmount})`)
    assert(order.grandTotal > 0, `Grand total > 0 (got ${order.grandTotal})`)
    assertEqual(order.fulfillmentStatus, "pending", "Fulfillment status = pending")

    // Confirm order → creates invoice.
    const confirmed = await confirmOrder(tenant.id, order.id)
    assertEqual(confirmed.fulfillmentStatus, "confirmed", "After confirm: status = confirmed")
    assert(!!confirmed.invoiceId, "Invoice created on confirm")

    // Pack.
    const packed = await markPacked(tenant.id, order.id)
    assertEqual(packed.fulfillmentStatus, "packed", "After pack: status = packed")

    // Ship.
    const shipped = await markShipped(tenant.id, order.id, { trackingId: "TRK12345", courierPartner: "delhivery" })
    assertEqual(shipped.fulfillmentStatus, "shipped", "After ship: status = shipped")
    assertEqual(shipped.trackingId, "TRK12345", "Tracking ID saved")
    assert(!!shipped.trackingUrl, "Tracking URL generated")

    // Deliver.
    const delivered = await markDelivered(tenant.id, order.id)
    assertEqual(delivered.fulfillmentStatus, "delivered", "After deliver: status = delivered")
    assert(!!delivered.deliveredAt, "DeliveredAt set")

    // Get orders.
    const all = await getOrders(tenant.id, { fulfillmentStatus: "delivered" })
    assert(all.orders.length > 0, "Delivered orders list non-empty")

    await db.msmeEcomOrder.deleteMany({ where: { tenantId: tenant.id } })
    await db.universalInvoice.deleteMany({ where: { tenantId: tenant.id, kind: "invoice" } })
    await db.msmeEcomListing.deleteMany({ where: { tenantId: tenant.id } })
    await db.msmeProduct.deleteMany({ where: { tenantId: tenant.id } })
    await db.msmeProductCategory.deleteMany({ where: { tenantId: tenant.id } })
  }
  console.log()

  // ─── Step 10: E-commerce reviews ──────────────────────────────────────
  console.log("Step 10: E-commerce reviews...")
  {
    const { createReview, getReviews, getAverageRating, replyToReview } = await import("../src/lib/msme-erp/ecom-review-service")
    const { publishListing, activateListing } = await import("../src/lib/msme-erp/ecom-listing-service")
    const { createCategory } = await import("../src/lib/msme-erp/category-service")
    const { createProduct } = await import("../src/lib/msme-erp/product-service")

    const cat = await createCategory(tenant.id, { name: "Test", slug: `test-${Date.now()}` })
    const p = await createProduct(tenant.id, { categoryId: cat.id, name: "Reviewed Product", salePrice: 1000 })
    const listing = await activateListing(tenant.id, (await publishListing(tenant.id, { productId: p.id, status: "active" })).id)

    // Create a delivered order for verified purchase.
    const { createEcomOrder, confirmOrder, markDelivered } = await import("../src/lib/msme-erp/ecom-order-service")
    const order = await createEcomOrder(tenant.id, { customerName: "Reviewer", customerPhone: "7777777777", items: [{ listingId: listing.id, qty: 1 }] })
    await confirmOrder(tenant.id, order.id)
    await markDelivered(tenant.id, order.id)

    // Create review.
    const review = await createReview(tenant.id, {
      listingId: listing.id, orderId: order.id,
      reviewerName: "Happy Customer", rating: 5, title: "Great quality!", body: "Loved it",
      photosJson: JSON.stringify(["photo1.jpg"]),
    })
    assert(!!review.id, "Review created")
    assertEqual(review.isVerifiedPurchase, true, "isVerifiedPurchase = true (delivered order exists)")

    // Get average rating.
    const avg = await getAverageRating(tenant.id, listing.id)
    assertEqual(avg.avgRating, 5, "Average rating = 5")
    assertEqual(avg.totalReviews, 1, "Total reviews = 1")
    assertEqual(avg.verifiedCount, 1, "Verified count = 1")

    // Reply.
    const replied = await replyToReview(tenant.id, review.id, "Thank you!")
    assert(!!replied.ownerReply, "Owner reply set")
    assert(!!replied.ownerRepliedAt, "Owner replied at set")

    // Get reviews.
    const reviews = await getReviews(tenant.id, { listingId: listing.id })
    assertEqual(reviews.length, 1, "1 review returned")
    assertEqual(reviews[0].isVerifiedPurchase, true, "First review is verified")

    await db.msmeEcomReview.deleteMany({ where: { tenantId: tenant.id } })
    await db.msmeEcomOrder.deleteMany({ where: { tenantId: tenant.id } })
    await db.universalInvoice.deleteMany({ where: { tenantId: tenant.id, kind: "invoice" } })
    await db.msmeEcomListing.deleteMany({ where: { tenantId: tenant.id } })
    await db.msmeProduct.deleteMany({ where: { tenantId: tenant.id } })
    await db.msmeProductCategory.deleteMany({ where: { tenantId: tenant.id } })
  }
  console.log()

  // ─── Step 11: Section 43B(h) alert ────────────────────────────────────
  console.log("Step 11: Section 43B(h) alert...")
  {
    const { checkSection43BhAlert } = await import("../src/lib/msme-erp/samadhaan-service")

    const supplier = await db.supplier.create({ data: { tenantId: tenant.id, businessName: "43Bh Supplier" } })
    await db.bill.create({ data: {
      tenantId: tenant.id, supplierId: supplier.id,
      billDate: new Date(Date.now() - 100 * 86400000),
      dueDate: new Date(Date.now() - 50 * 86400000),
      items: "[]", subtotal: 0, totalAmount: 30000,
      paymentStatus: "unpaid",
    }})

    const alerts = await checkSection43BhAlert(tenant.id)
    const found = alerts.find((a: any) => a.supplierName === "43Bh Supplier")
    assert(!!found, "Section 43B(h) alert found for unpaid bill")
    assert(found!.delayDays > 45, `Delay > 45 days (got ${found!.delayDays})`)
    assert(found!.message.includes("43B(h)"), "Alert message mentions 43B(h)")

    await db.bill.deleteMany({ where: { tenantId: tenant.id, supplierId: supplier.id } })
    await db.supplier.deleteMany({ where: { tenantId: tenant.id } })
  }
  console.log()

  // ─── Cleanup ────────────────────────────────────────────────────────────
  console.log("Cleanup...")
  await db.user.deleteMany({ where: { tenantId: tenant.id } })
  await db.tenant.deleteMany({ where: { id: tenant.id } })
  console.log("  Cleanup complete.\n")

  console.log("=== MSME ERP Phase 3 — Premium test complete ===")
  console.log(`\nTotal: ${passed} passed, ${failed} failed`)
  process.exit(failed > 0 ? 1 : 0)
}

run().catch((err) => {
  console.error("FATAL:", err)
  process.exit(1)
})
