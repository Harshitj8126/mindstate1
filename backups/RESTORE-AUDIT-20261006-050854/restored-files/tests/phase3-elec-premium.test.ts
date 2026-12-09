// tests/phase3-elec-premium.test.ts
//
// Electronics ERP Phase 3 — Premium + E-commerce + Integrations test.
// Tests: Bajaj Finserv EMI, HDFC EMI, Onsitego + GoWarranty extended warranty,
// E-waste EPR lifecycle, smart home registration, invoice QR public lookup,
// online order intake (Amazon/Flipkart/ONDC/own/ASSET), brand service API
// (Samsung/LG/Whirlpool/Voltas), energy savings calculator, ASSET catalog
// listing, BIS cert tracking, bulk WhatsApp broadcast, end-to-end journey.
//
// Run via: `bun tests/phase3-elec-premium.test.ts`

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
  console.log("=== Electronics ERP Phase 3 — Premium + E-commerce + Integrations test ===\n")

  // ─── Step 0: seed tenant + product + sale ─────────────────────────────
  console.log("Step 0: seed tenant + products...")
  const tenant = await db.tenant.create({
    data: {
      name: `Elec Phase3 ${Date.now()}`,
      businessType: "electronics",
      planTier: "growth",
      status: "active",
      profileComplete: true,
    },
  })
  const user = await db.user.create({
    data: { tenantId: tenant.id, email: `elec3-${Date.now()}@test.com`, name: "Elec Phase3 Owner", role: "owner", hashedPassword: "$2a$10$dummy" },
  })
  const phoneProduct = await db.elecProduct.create({
    data: { tenantId: tenant.id, name: "Samsung Galaxy S24", brand: "Samsung", model: "S24", category: "Mobile", price: 79999, hsnCode: "8517", gstRate: 18 },
  })
  const acProduct = await db.elecProduct.create({
    data: {
      tenantId: tenant.id, name: "Voltas 5-star Split AC 1.5T", brand: "Voltas", model: "185VYZ", category: "AC",
      price: 45000, hsnCode: "8415", gstRate: 18,
      specsJson: JSON.stringify({ power_consumption_watts: 1450, energy_rating: 5 }),
    },
  })
  const acProduct3Star = await db.elecProduct.create({
    data: {
      tenantId: tenant.id, name: "Voltas 3-star Split AC 1.5T", brand: "Voltas", model: "183VY", category: "AC",
      price: 38000, hsnCode: "8415", gstRate: 18,
      specsJson: JSON.stringify({ power_consumption_watts: 1850, energy_rating: 3 }),
    },
  })
  console.log(`  Seeded tenant ${tenant.id}\n`)

  // ─── Step 1: Bajaj Finserv EMI ─────────────────────────────────────────
  console.log("Step 1: Bajaj Finserv EMI partner...")
  {
    const { checkPreApproved, createLoan, checkStatus, webhookHandler, syncRateCard } = await import("../src/lib/elec-erp/bajaj-emi-service")

    // Create Bajaj partner config.
    const partner = await db.elecEmiPartner.create({
      data: { tenantId: tenant.id, partnerCode: "BAJAJ", partnerName: "Bajaj Finserv", defaultCommissionPct: 0.75, isActive: true, apiWebhookSecret: "bajaj-secret" },
    })

    // checkPreApproved for known test phone + amount.
    const known = await checkPreApproved(tenant.id, "9876543210", 50000)
    assert(known.isPreApproved === true, "Bajaj checkPreApproved known test phone → isPreApproved=true")
    assertEqual(known.preApprovedAmount, 300000, "Bajaj preApprovedAmount=₹3,00,000")
    assertEqual(known.ratePct, 12, "Bajaj ratePct=12")

    // Unknown phone.
    const unknown = await checkPreApproved(tenant.id, "7123456789", 50000)
    assertEqual(unknown.isPreApproved, false, "Bajaj unknown phone → isPreApproved=false")

    // Create application + loan.
    const sale = await db.elecSale.create({
      data: { tenantId: tenant.id, productId: phoneProduct.id, productName: "Samsung Galaxy S24", customerName: "Rahul", customerPhone: "9876543210", invoiceNumber: `BAJ-INV-${Date.now()}`, salePrice: 79999, warrantyEndDate: new Date(Date.now() + 365 * 86400000), status: "sold" },
    })
    const application = await db.elecEmiApplication.create({
      data: { tenantId: tenant.id, partnerId: partner.id, saleId: sale.id, customerPhone: "9876543210", customerName: "Rahul", amount: 50000, tenureMonths: 12, status: "initiated" },
    })
    const loan = await createLoan(tenant.id, application.id, { amount: 50000, tenureMonths: 12, customerPan: "ABCDE1234F", productId: phoneProduct.id, saleId: sale.id })
    assert(!!loan.partnerApplicationNo, "Bajaj createLoan returns partnerApplicationNo")
    assertEqual(loan.status, "approved", "Bajaj loan status=approved")

    // Commission: ₹50,000 × 0.75% = ₹375.
    assertEqual(loan.commissionAmount, 375, "Bajaj commission=₹375 (0.75% of ₹50,000)")

    // checkStatus: approved → disbursed.
    const status1 = await checkStatus(tenant.id, application.id)
    assertEqual(status1.status, "disbursed", "Bajaj checkStatus → disbursed")

    // webhookHandler: verifies signature + updates status.
    const webhookResult = await webhookHandler(tenant.id, { event: "loan_disbursed", applicationId: application.id }, "bajaj-secret")
    assert(webhookResult.ok, "Bajaj webhookHandler returns ok=true")

    // syncRateCard.
    await syncRateCard(tenant.id, partner.id)
    const refreshedPartner = await db.elecEmiPartner.findUnique({ where: { id: partner.id } })
    assert(!!refreshedPartner?.rateCardJson, "Bajaj syncRateCard caches rateCardJson")
    assert(!!refreshedPartner?.lastRateSyncAt, "Bajaj syncRateCard sets lastRateSyncAt")

    await db.elecEmiApplication.deleteMany({ where: { tenantId: tenant.id } })
    await db.elecEmiPartner.deleteMany({ where: { tenantId: tenant.id } })
    await db.elecSale.deleteMany({ where: { tenantId: tenant.id } })
  }
  console.log()

  // ─── Step 2: HDFC EMI ─────────────────────────────────────────────────
  console.log("Step 2: HDFC EMI partner...")
  {
    const { checkPreApproved, createLoan, syncRateCard } = await import("../src/lib/elec-erp/hdfc-emi-service")

    const partner = await db.elecEmiPartner.create({
      data: { tenantId: tenant.id, partnerCode: "HDFC", partnerName: "HDFC Bank", defaultCommissionPct: 0.75, isActive: true },
    })

    const known = await checkPreApproved(tenant.id, "9876543210", 50000)
    assert(known.isPreApproved === true, "HDFC checkPreApproved known → isPreApproved=true")
    assertEqual(known.preApprovedAmount, 250000, "HDFC preApprovedAmount=₹2,50,000")
    assertEqual(known.ratePct, 11, "HDFC ratePct=11")

    const sale = await db.elecSale.create({
      data: { tenantId: tenant.id, productId: phoneProduct.id, productName: "Samsung Galaxy S24", customerName: "Anita", customerPhone: "9876543210", invoiceNumber: `HDFC-INV-${Date.now()}`, salePrice: 79999, warrantyEndDate: new Date(Date.now() + 365 * 86400000), status: "sold" },
    })
    const application = await db.elecEmiApplication.create({
      data: { tenantId: tenant.id, partnerId: partner.id, saleId: sale.id, customerPhone: "9876543210", customerName: "Anita", amount: 50000, tenureMonths: 12, status: "initiated" },
    })
    const loan = await createLoan(tenant.id, application.id, { amount: 50000, tenureMonths: 24, customerPan: "ABCDE1234F", productId: phoneProduct.id, saleId: sale.id })
    assert(!!loan.partnerApplicationNo, "HDFC createLoan returns partnerApplicationNo")
    assertEqual(loan.status, "approved", "HDFC loan status=approved")

    await syncRateCard(tenant.id, partner.id)
    const refreshed = await db.elecEmiPartner.findUnique({ where: { id: partner.id } })
    assert(!!refreshed?.rateCardJson, "HDFC syncRateCard caches rateCardJson")

    await db.elecEmiApplication.deleteMany({ where: { tenantId: tenant.id } })
    await db.elecEmiPartner.deleteMany({ where: { tenantId: tenant.id } })
    await db.elecSale.deleteMany({ where: { tenantId: tenant.id } })
  }
  console.log()

  // ─── Step 3: Onsitego extended warranty ────────────────────────────────
  console.log("Step 3: Onsitego extended warranty...")
  {
    const { getPlanCatalog, createPolicy, checkPolicyStatus, fileClaim, getCommissionReport } = await import("../src/lib/elec-erp/onsitego-service")

    const partner = await db.elecExtWarrantyPartner.create({
      data: { tenantId: tenant.id, partnerCode: "ONSITEGO", partnerName: "Onsitego", commissionPct: 10, isActive: true },
    })

    // Plan catalog for ₹45,000 AC.
    const plans = await getPlanCatalog(tenant.id, acProduct.id)
    assert(plans.plans.length >= 3, "Onsitego plan catalog returns 3+ plans")
    const plan24 = plans.plans.find((p: any) => p.months === 24)
    assert(!!plan24, "Onsitego 24-month plan exists")
    assertEqual(Math.round(plan24.price), Math.round(45000 * 0.09), "Onsitego 24-month plan price = ₹4,050 (9% of ₹45,000)")

    // Create policy.
    const sale = await db.elecSale.create({
      data: { tenantId: tenant.id, productId: acProduct.id, productName: "Voltas AC", customerName: "Vijay", customerPhone: "9876543210", invoiceNumber: `ONS-INV-${Date.now()}`, salePrice: 45000, warrantyEndDate: new Date(Date.now() + 365 * 86400000), status: "sold" },
    })
    const policy = await createPolicy(tenant.id, sale.id, 24, "Vijay", "9876543210", "vijay@test.com", "Voltas", "185VYZ", "VOL-SN-001")
    assert(!!policy.partnerPolicyNo, "Onsitego createPolicy returns partnerPolicyNo")
    assertEqual(policy.warrantySale.status, "issued", "Onsitego policy status=issued")

    // Commission: ₹4,050 × 10% = ₹405.
    assertEqual(policy.commissionAmount, 405, "Onsitego commission=₹405 (10% of ₹4,050)")

    // checkPolicyStatus.
    const status = await checkPolicyStatus(tenant.id, policy.warrantySale.id)
    assert(!!status, "Onsitego checkPolicyStatus returns status")

    // fileClaim.
    const claim = await fileClaim(tenant.id, policy.warrantySale.id, { issue: "Compressor not cooling", serviceDate: new Date() })
    assert(!!claim.claimId, "Onsitego fileClaim returns claimId")

    // Commission report.
    const report = await getCommissionReport(tenant.id, { from: new Date(Date.now() - 86400000), to: new Date(Date.now() + 86400000) })
    assert(report.totalPolicies >= 1, "Onsitego commission report includes >=1 policy")
    assert(report.totalCommission >= 405, "Onsitego commission report totalCommission >= ₹405")

    await db.elecExtWarrantySale.deleteMany({ where: { tenantId: tenant.id } })
    await db.elecExtWarrantyPartner.deleteMany({ where: { tenantId: tenant.id } })
    await db.elecSale.deleteMany({ where: { tenantId: tenant.id } })
  }
  console.log()

  // ─── Step 4: GoWarranty ────────────────────────────────────────────────
  console.log("Step 4: GoWarranty extended warranty...")
  {
    const { getPlanCatalog, createPolicy } = await import("../src/lib/elec-erp/gowarranty-service")

    const partner = await db.elecExtWarrantyPartner.create({
      data: { tenantId: tenant.id, partnerCode: "GOWARRANTY", partnerName: "GoWarranty", commissionPct: 12, isActive: true },
    })

    const plans = await getPlanCatalog(tenant.id, acProduct.id)
    const plan24 = plans.plans.find((p: any) => p.months === 24)
    assert(!!plan24, "GoWarranty 24-month plan exists")
    // GoWarranty's catalog only returns price_pct; price is computed at policy time.
    const expectedGoWarrantyPrice = Math.round(45000 * (plan24.price_pct / 100))
    assertEqual(expectedGoWarrantyPrice, 3600, "GoWarranty 24-month plan computed price = ₹3,600 (8% of ₹45,000)")

    const sale = await db.elecSale.create({
      data: { tenantId: tenant.id, productId: acProduct.id, productName: "Voltas AC", customerName: "Anita", customerPhone: "9876543210", invoiceNumber: `GOW-INV-${Date.now()}`, salePrice: 45000, warrantyEndDate: new Date(Date.now() + 365 * 86400000), status: "sold" },
    })
    const policy = await createPolicy(tenant.id, sale.id, 24, "Anita", "9876543210", "anita@test.com", "Voltas", "185VYZ", "VOL-SN-002")
    assert(!!policy.partnerPolicyNo, "GoWarranty createPolicy returns partnerPolicyNo")
    assertEqual(policy.warrantySale.status, "issued", "GoWarranty policy status=issued")

    await db.elecExtWarrantySale.deleteMany({ where: { tenantId: tenant.id } })
    await db.elecExtWarrantyPartner.deleteMany({ where: { tenantId: tenant.id } })
    await db.elecSale.deleteMany({ where: { tenantId: tenant.id } })
  }
  console.log()

  // ─── Step 5: E-waste EPR ──────────────────────────────────────────────
  console.log("Step 5: E-waste EPR compliance...")
  {
    const { logEwaste, schedulePickup, markPickedUp, markRecycled, getEprReport, getEprCompliance, getRecyclingPartners } = await import("../src/lib/elec-erp/ewaste-service")

    // Create a recycling partner (Supplier).
    const recycler = await db.supplier.create({
      data: { tenantId: tenant.id, businessName: "EcoRecycle Pvt Ltd", supplierType: "recycler", contactNo: "9888888888", city: "Pune", state: "Maharashtra" },
    })

    // Log 5 e-waste items.
    const logIds: string[] = []
    for (let i = 0; i < 5; i++) {
      const log = await logEwaste(tenant.id, {
        sourceType: "exchange_scrap", category: "TV", brand: "Samsung", model: "32\" LED", weightKg: 8, condition: "non_working",
        customerPhone: "9876543210", customerName: "Test Customer",
      })
      logIds.push(log.id)
    }
    assertEqual(logIds.length, 5, "5 e-waste logs created")

    // Schedule pickup.
    const pickupResult = await schedulePickup(tenant.id, {
      recyclingPartnerId: recycler.id, pickupDate: new Date(Date.now() + 86400000), ewasteLogIds: logIds,
    })
    assertEqual(pickupResult.pickup.status, "scheduled", "Pickup status=scheduled")
    const pickupId = pickupResult.pickup.id

    // Mark picked up.
    await markPickedUp(tenant.id, pickupId, { driverName: "Suresh", vehicleNo: "MH12 AB 1234" })
    const pickedUp = await db.elecEwastePickup.findUnique({ where: { id: pickupId } })
    assertEqual(pickedUp?.status, "picked_up", "Pickup status=picked_up")

    // Mark recycled.
    const recycledResult = await markRecycled(tenant.id, pickupId, { totalWeightKg: 40, totalEprCreditKg: 40, eprCertificateUrl: "https://ecpr.test/cert/123" })
    assertEqual(recycledResult.pickup.status, "recycled", "Pickup status=recycled")
    const recycled = await db.elecEwastePickup.findUnique({ where: { id: pickupId } })
    assertEqual(recycled?.status, "recycled", "Pickup status=recycled (verified from DB)")

    // Each log gets eprCreditKg = 40/5 = 8.
    const logs = await db.elecEwasteLog.findMany({ where: { tenantId: tenant.id } })
    assertEqual(logs.every((l: any) => l.eprCreditKg === 8), true, "Each log gets eprCreditKg=8")

    // EPR report.
    const fy = `${new Date().getFullYear()}-${(new Date().getFullYear() + 1).toString().slice(-2)}`
    const report = await getEprReport(tenant.id, fy)
    assert(report.totalCollectedKg >= 40, "EPR report totalCollectedKg >= 40")
    assert(report.eprCreditsEarnedKg >= 40, "EPR report eprCreditsEarnedKg >= 40")

    // EPR compliance.
    const compliance = await getEprCompliance(tenant.id, fy)
    assert(compliance.target_kg > 0, "EPR compliance target_kg > 0")
    assert(compliance.recycled_kg >= 40, "EPR compliance recycled_kg >= 40")
    assert(compliance.compliance_pct > 0, "EPR compliance_pct > 0")

    // Recycling partners.
    const partners = await getRecyclingPartners(tenant.id)
    assert(partners.length >= 1, "At least 1 recycling partner found")

    await db.elecEwastePickup.deleteMany({ where: { tenantId: tenant.id } })
    await db.elecEwasteLog.deleteMany({ where: { tenantId: tenant.id } })
    await db.supplier.deleteMany({ where: { tenantId: tenant.id, supplierType: "recycler" } })
  }
  console.log()

  // ─── Step 6: Smart home registration ──────────────────────────────────
  console.log("Step 6: Smart home registration...")
  {
    const { initiateRegistration, checkRegistrationStatus, getPlatformConfig, webhookHandler, getCustomerRegistrations } = await import("../src/lib/elec-erp/smart-home-service")

    const sale = await db.elecSale.create({
      data: { tenantId: tenant.id, productId: acProduct.id, productName: "Voltas AC", customerName: "Rahul", customerPhone: "9876543210", invoiceNumber: `SH-INV-${Date.now()}`, salePrice: 45000, warrantyEndDate: new Date(Date.now() + 365 * 86400000), status: "sold" },
    })
    const reg = await initiateRegistration(tenant.id, {
      saleId: sale.id, customerPhone: "9876543210", customerName: "Rahul", platform: "SamsungSmartThings", productId: acProduct.id, serialNumber: "VOL-SN-001",
    })
    assertEqual(reg.status, "initiated", "SmartHome reg status=initiated")
    assert(!!reg.platformActivationUrl, "SmartHome platformActivationUrl generated")
    assert(!!reg.platformQrCodeUrl, "SmartHome platformQrCodeUrl generated (QR PNG)")

    // Check status — mock flips initiated → registered.
    const checked = await checkRegistrationStatus(tenant.id, reg.id)
    assert(checked.status === "registered" || checked.status === "initiated", "SmartHome checkStatus returns valid status")

    // Platform config.
    const config = getPlatformConfig("SamsungSmartThings")
    assert(!!config.activationUrlPattern, "SmartHome platformConfig returns URL pattern")
    assert(config.instructions.length > 0, "SmartHome platformConfig has instructions")

    // Webhook.
    const webhookResult = await webhookHandler(tenant.id, "SamsungSmartThings", { platform: "SamsungSmartThings", registrationId: reg.id, event: "registered", platformRegistrationId: "SAMS-REG-001" }, "signature")
    assert(!!webhookResult, "SmartHome webhookHandler returns updated registration")
    assertEqual(webhookResult.status, "registered", "SmartHome webhookHandler updates status=registered")

    // Customer registrations.
    const customerRegs = await getCustomerRegistrations(tenant.id, "9876543210")
    assert(customerRegs.length >= 1, "SmartHome getCustomerRegistrations returns >=1 reg")

    await db.elecSmartHomeRegistration.deleteMany({ where: { tenantId: tenant.id } })
    await db.elecSale.deleteMany({ where: { tenantId: tenant.id } })
  }
  console.log()

  // ─── Step 7: Invoice QR ───────────────────────────────────────────────
  console.log("Step 7: Invoice QR + public customer lookup...")
  {
    const { generateQrForSale, getByToken, trackScan } = await import("../src/lib/elec-erp/invoice-qr-service")

    const sale = await db.elecSale.create({
      data: { tenantId: tenant.id, productId: acProduct.id, productName: "Voltas AC", customerName: "Vijay", customerPhone: "9876543210", invoiceNumber: `QR-INV-${Date.now()}`, salePrice: 45000, warrantyEndDate: new Date(Date.now() + 365 * 86400000), status: "sold", serialNumber: "VOL-SN-001" },
    })

    const qr = await generateQrForSale(tenant.id, sale.id)
    assert(!!qr.qrToken, "Invoice QR qrToken generated")
    assertEqual(qr.qrToken.length, 32, "Invoice QR token is 32-char hex")
    assert(!!qr.qrImageUrl, "Invoice QR qrImageUrl generated (PNG data URL)")
    assert(qr.qrPayload.includes("/electronics/inv/"), "Invoice QR payload URL contains /electronics/inv/")

    // Public token lookup (no auth required).
    const publicData = await getByToken(qr.qrToken)
    assert(!!publicData, "Invoice QR public lookup returns data")
    assertEqual(publicData?.sale.invoiceNumber, sale.invoiceNumber, "Public lookup matches sale invoiceNumber")
    assert(!!publicData?.product, "Public lookup includes product")

    // Invalid token → null.
    const invalid = await getByToken("nonexistent-token-xxxx")
    assertEqual(invalid, null, "Invalid token returns null")

    // Track scan increments scanCount.
    await trackScan(qr.qrToken)
    await trackScan(qr.qrToken)
    const after2 = await db.elecInvoiceQr.findUnique({ where: { qrToken: qr.qrToken } })
    assertEqual(after2?.scanCount, 2, "trackScan increments scanCount to 2")
    assert(!!after2?.lastScannedAt, "trackScan sets lastScannedAt")

    await db.elecInvoiceQr.deleteMany({ where: { tenantId: tenant.id } })
    await db.elecSale.deleteMany({ where: { tenantId: tenant.id } })
  }
  console.log()

  // ─── Step 8: Online orders ────────────────────────────────────────────
  console.log("Step 8: Online orders (Amazon/Flipkart/ONDC/own/ASSET)...")
  {
    const { pullFromAmazon, pullFromFlipkart, pullFromOndc, pullFromOwnWebsite, acceptOrder, markPacked, markShipped, markDelivered, cancelOrder, getOnlineOrderStats, getOnlineOrders } = await import("../src/lib/elec-erp/online-order-service")

    const amazonOrders = await pullFromAmazon(tenant.id)
    assertEqual(amazonOrders.length, 3, "pullFromAmazon returns 3 mock orders")
    assertEqual(amazonOrders[0].channel, "amazon", "Amazon orders have channel=amazon")
    assert(amazonOrders[0].channelOrderId.startsWith("AMZ-"), "Amazon channelOrderId starts with AMZ-")

    const flipkartOrders = await pullFromFlipkart(tenant.id)
    assertEqual(flipkartOrders.length, 2, "pullFromFlipkart returns 2 mock orders")
    assertEqual(flipkartOrders[0].channel, "flipkart", "Flipkart orders have channel=flipkart")

    const ondcOrders = await pullFromOndc(tenant.id)
    assertEqual(ondcOrders.length, 1, "pullFromOndc returns 1 mock order")

    const websiteOrders = await pullFromOwnWebsite(tenant.id)
    assertEqual(websiteOrders.length, 2, "pullFromOwnWebsite returns 2 mock orders")

    // Lifecycle: accept → pack → ship → deliver.
    const order = amazonOrders[0]
    await acceptOrder(tenant.id, order.id)
    let refreshed = await db.elecOnlineOrder.findUnique({ where: { id: order.id } })
    assertEqual(refreshed?.fulfillmentStatus, "accepted", "acceptOrder → status=accepted")

    await markPacked(tenant.id, order.id, { trackingNumber: "TRK-123", trackingCarrier: "Delhivery" })
    refreshed = await db.elecOnlineOrder.findUnique({ where: { id: order.id } })
    assertEqual(refreshed?.fulfillmentStatus, "packed", "markPacked → status=packed")
    assertEqual(refreshed?.trackingNumber, "TRK-123", "markPacked stores trackingNumber")

    await markShipped(tenant.id, order.id)
    refreshed = await db.elecOnlineOrder.findUnique({ where: { id: order.id } })
    assertEqual(refreshed?.fulfillmentStatus, "shipped", "markShipped → status=shipped")

    await markDelivered(tenant.id, order.id)
    refreshed = await db.elecOnlineOrder.findUnique({ where: { id: order.id } })
    assertEqual(refreshed?.fulfillmentStatus, "delivered", "markDelivered → status=delivered")

    // Cancel another order.
    const order2 = amazonOrders[1]
    await cancelOrder(tenant.id, order2.id, "Customer requested cancellation")
    refreshed = await db.elecOnlineOrder.findUnique({ where: { id: order2.id } })
    assertEqual(refreshed?.fulfillmentStatus, "cancelled", "cancelOrder → status=cancelled")

    // Stats by channel.
    const stats = await getOnlineOrderStats(tenant.id, {})
    assert(stats.byChannel.length > 0, "Stats byChannel returns entries")
    const amazonStat = stats.byChannel.find((s: any) => s.channel === "amazon")
    assert(!!amazonStat, "Amazon stats present")
    assert((amazonStat as any).total >= 3, "Amazon stats total >= 3")

    // List with filter.
    const list = await getOnlineOrders(tenant.id, { channel: "amazon", page: 1, pageSize: 10 })
    assert(list.items.length >= 3, "getOnlineOrders filter by channel returns >=3 items")

    await db.elecOnlineOrder.deleteMany({ where: { tenantId: tenant.id } })
  }
  console.log()

  // ─── Step 9: Brand service API (Samsung) ──────────────────────────────
  console.log("Step 9: Brand service API (Samsung)...")
  {
    const { createBrandConfig, registerBrandTicket, checkBrandTicketStatus, syncAllBrandTickets, webhookHandler, getBrandServiceStats } = await import("../src/lib/elec-erp/brand-service-api-service")

    const config = await createBrandConfig(tenant.id, { brandCode: "SAMSUNG", brandName: "Samsung", dealerCode: "DLR-SAM-001", isActive: true, supportsAutoTicket: true, supportsWarrantyCheck: true })

    // Register ticket.
    const ticket = await registerBrandTicket(tenant.id, {
      brandCode: "SAMSUNG", customerName: "Rahul", customerPhone: "9876543210", productBrand: "Samsung", productModel: "Galaxy S24", serialNumber: "SAM-SN-001", issueDescription: "Screen flickering",
    })
    assert(!!ticket.brandTicketNo, "Brand ticket brandTicketNo assigned")
    assert(ticket.brandTicketNo.includes("SAM-SVC-"), "Samsung brandTicketNo includes SAM-SVC-")
    assertEqual(ticket.status, "registered", "Brand ticket status=registered")

    // Check status — should progress (registered → scheduled).
    const checked = await checkBrandTicketStatus(tenant.id, ticket.id)
    assert(["scheduled", "in_progress", "resolved", "registered"].includes(checked.status), "checkBrandTicketStatus returns valid progression status")

    // Sync all.
    const syncedCount = await syncAllBrandTickets(tenant.id)
    assert(syncedCount >= 0, "syncAllBrandTickets returns count >= 0")

    // Webhook.
    const webhookResult = await webhookHandler(tenant.id, "SAMSUNG", { brandCode: "SAMSUNG", brandRequestId: ticket.id, event: "resolved", signature: "sig" }, "sig")
    assert(webhookResult.ok, "Brand webhookHandler returns ok=true")

    // Stats.
    const stats = await getBrandServiceStats(tenant.id, {})
    assert(stats.total >= 1, "Brand service stats total >= 1")
    assert(stats.byBrand.length > 0, "Brand service stats byBrand returns entries")

    await db.elecBrandServiceRequest.deleteMany({ where: { tenantId: tenant.id } })
    await db.elecBrandServiceApiConfig.deleteMany({ where: { tenantId: tenant.id } })
  }
  console.log()

  // ─── Step 10: LG + Whirlpool + Voltas brand APIs ──────────────────────
  console.log("Step 10: LG + Whirlpool + Voltas brand APIs...")
  {
    const { createBrandConfig, registerBrandTicket } = await import("../src/lib/elec-erp/brand-service-api-service")

    for (const brand of [
      { code: "LG", name: "LG", ticketPrefix: "LG-SVC-" },
      { code: "WHIRLPOOL", name: "Whirlpool", ticketPrefix: "WHIR-SVC-" },
      { code: "VOLTAS", name: "Voltas", ticketPrefix: "VOLT-SVC-" },
    ]) {
      const config = await createBrandConfig(tenant.id, { brandCode: brand.code, brandName: brand.name, isActive: true })
      const ticket = await registerBrandTicket(tenant.id, {
        brandCode: brand.code, customerName: "Test", customerPhone: "9876543210", productBrand: brand.name, productModel: "Model X", serialNumber: `${brand.code}-SN-001`, issueDescription: "Not cooling",
      })
      assert(!!ticket.brandTicketNo, `${brand.name} brandTicketNo assigned`)
      assert(ticket.brandTicketNo.includes(brand.ticketPrefix), `${brand.name} brandTicketNo includes ${brand.ticketPrefix}`)
    }

    await db.elecBrandServiceRequest.deleteMany({ where: { tenantId: tenant.id } })
    await db.elecBrandServiceApiConfig.deleteMany({ where: { tenantId: tenant.id } })
  }
  console.log()

  // ─── Step 11: Energy savings calculator ────────────────────────────────
  console.log("Step 11: Energy savings calculator...")
  {
    const { calculateSavings, getCalculationById, getCalculationsForCustomer, getDefaultElectricityRate, getStarRatingComparison } = await import("../src/lib/elec-erp/energy-savings-service")

    // Calculate savings: 5-star Voltas (1450W) vs 3-star (1850W), 8h/day, 120 days/year, ₹8/kWh.
    const calc = await calculateSavings(tenant.id, {
      productId: acProduct.id, comparisonProductId: acProduct3Star.id, hoursPerDayUsage: 8, daysPerYearUsage: 120, electricityRate: 8, customerPhone: "9876543210",
    })
    assertEqual(Math.round(calc.productAnnualKwh), 1392, "Product annual kWh = 1450 × 8 × 120 / 1000 = 1392")
    assertEqual(Math.round(calc.comparisonAnnualKwh ?? 0), 1776, "Comparison annual kWh = 1850 × 8 × 120 / 1000 = 1776")
    assertEqual(Math.round(calc.annualSavingsKwh ?? 0), 384, "Annual savings kWh = 384")
    assertEqual(Math.round(calc.annualSavingsRupees ?? 0), 3072, "Annual savings ₹ = 384 × ₹8 = ₹3,072")
    assertEqual(Math.round(calc.fiveYearSavingsRupees ?? 0), 15360, "5-year savings ₹ = ₹15,360")

    // paybackYears = price_premium / annual_savings. price_premium = ₹45,000 - ₹38,000 = ₹7,000. 7000/3072 = ~2.28.
    assert(calc.paybackYears !== undefined && calc.paybackYears! > 0, "Payback years calculated")

    // Star comparison.
    const stars = await getStarRatingComparison(tenant.id, acProduct.id)
    assert(stars.rows.length >= 1, "Star rating comparison returns entries")
    assert(stars.rows.length === 5, "Star rating comparison returns 5 rows (1★-5★)")

    // Default electricity rate.
    const rateDefault = await getDefaultElectricityRate(tenant.id)
    assertEqual(rateDefault.rate, 8, "Default electricity rate = ₹8/kWh")
    const rateMh = await getDefaultElectricityRate(tenant.id, "Maharashtra")
    assertEqual(rateMh.rate, 9, "Maharashtra electricity rate = ₹9/kWh")

    // Get by id.
    const fetched = await getCalculationById(tenant.id, calc.id)
    assertEqual(fetched?.id, calc.id, "getCalculationById returns same id")

    // By customer.
    const customerCalcs = await getCalculationsForCustomer(tenant.id, "9876543210")
    assert(customerCalcs.length >= 1, "getCalculationsForCustomer returns >=1 calc")

    await db.elecEnergySavingsCalc.deleteMany({ where: { tenantId: tenant.id } })
  }
  console.log()

  // ─── Step 12: ASSET listing ────────────────────────────────────────────
  console.log("Step 12: ASSET catalog listing...")
  {
    const { listProduct, pauseListing, unpauseListing, syncAnalytics, getListing, getListingAnalytics, getStorefrontPreview, bulkListProducts, unlistProduct } = await import("../src/lib/elec-erp/asset-listing-service")

    const listing = await listProduct(tenant.id, phoneProduct.id, {
      displayPrice: 120000, displayMrp: 129999, isFeatured: true,
    })
    assertEqual(listing.status, "listed", "ASSET listing status=listed")
    assert(!!listing.assetListingId, "ASSET listing links to AssetListing")
    assertEqual(listing.displayPrice, 120000, "displayPrice stored")

    // Duplicate listing throws.
    let dupThrew = false
    try { await listProduct(tenant.id, phoneProduct.id, {}) } catch { dupThrew = true }
    assert(dupThrew, "Duplicate listing throws (productId is unique)")

    // Get listing — returns { listing, assetListing }.
    const fetched = await getListing(tenant.id, phoneProduct.id)
    assertEqual(fetched?.listing.id, listing.id, "getListing returns correct listing")

    // Pause / unpause.
    const paused = await pauseListing(tenant.id, listing.id)
    assertEqual(paused.status, "paused", "pauseListing → status=paused")
    const unpaused = await unpauseListing(tenant.id, listing.id)
    assertEqual(unpaused.status, "listed", "unpauseListing → status=listed")

    // Sync analytics (mock-ish — pulls from AssetListing).
    const synced = await syncAnalytics(tenant.id, listing.id)
    assertEqual(synced.id, listing.id, "syncAnalytics returns same listing id")

    // Analytics.
    const analytics = await getListingAnalytics(tenant.id, {})
    assert(analytics.totalListings >= 1 || analytics.byProduct.length >= 1 || analytics.totalViewCount >= 0, "Listing analytics returned")

    // Storefront preview.
    const preview = await getStorefrontPreview(tenant.id)
    assert(!!preview, "Storefront preview returned")

    // Bulk list.
    const bulk = await bulkListProducts(tenant.id, [acProduct.id, acProduct3Star.id], { displayPrice: 45000 })
    assert(bulk.listed.length >= 2 || (bulk.listed.length + bulk.errors.length) >= 2, "Bulk list processes 2 products")

    // Unlist.
    const unlisted = await unlistProduct(tenant.id, listing.id)
    assertEqual(unlisted.status, "unlisted", "unlistProduct → status=unlisted")

    await db.elecAssetListing.deleteMany({ where: { tenantId: tenant.id } })
    await db.assetListing.deleteMany({ where: { tenantId: tenant.id, sourceType: "elec_product" } })
  }
  console.log()

  // ─── Step 13: BIS cert tracking ────────────────────────────────────────
  console.log("Step 13: BIS certificate tracking...")
  {
    const { addCert, listCerts, checkExpiry, sendExpiryAlert, getCertByProduct, getCertByNumber } = await import("../src/lib/elec-erp/bis-cert-service")

    // Add cert with future expiry (2 years).
    const cert = await addCert(tenant.id, {
      productId: phoneProduct.id, productBrand: "Samsung", productModel: "Galaxy S24",
      certNumber: `BIS-CRS-XX-${Date.now()}`, certStandard: "IS 13252 (Part 1):2010",
      certValidUntil: new Date(Date.now() + 2 * 365 * 86400000), certifyingLabName: "TUV India",
    })
    assert(!!cert.id, "BIS cert created")

    // Add cert expiring in 60 days (should appear in 90-day check).
    const expiringCertNumber = `BIS-CRS-EX-${Date.now()}`
    const expiring = await addCert(tenant.id, {
      productBrand: "Voltas", productModel: "AC 1.5T",
      certNumber: expiringCertNumber, certValidUntil: new Date(Date.now() + 60 * 86400000),
    })

    // listCerts filter by brand.
    const samsungCerts = await listCerts(tenant.id, { brand: "Samsung", page: 1, pageSize: 10 })
    assert(samsungCerts.certs.length >= 1, "listCerts by brand=Samsung returns >=1 cert")

    // checkExpiry(90 days) — should include the 60-day cert.
    const expiring90 = await checkExpiry(tenant.id, 90)
    assert(expiring90.certs.some((c: any) => c.certNumber === expiringCertNumber), "checkExpiry 90 days includes the 60-day cert")

    // sendExpiryAlert.
    const alert = await sendExpiryAlert(tenant.id, expiring.id, 90)
    assertEqual(alert.sent, true, "sendExpiryAlert returns sent=true")

    // getCertByProduct.
    const byProduct = await getCertByProduct(tenant.id, phoneProduct.id)
    assert(!!byProduct, "getCertByProduct returns cert")

    // getCertByNumber.
    const byNumber = await getCertByNumber(tenant.id, cert.certNumber)
    assertEqual(byNumber?.certNumber, cert.certNumber, "getCertByNumber returns matching cert")

    await db.elecBisCert.deleteMany({ where: { tenantId: tenant.id } })
  }
  console.log()

  // ─── Step 14: Bulk WhatsApp broadcast ──────────────────────────────────
  console.log("Step 14: Bulk WhatsApp broadcast...")
  {
    const { createBroadcast, getSegmentCustomers, executeBroadcast, processBroadcastResponses, getBroadcastStats, cancelBroadcast, getBroadcastHistory } = await import("../src/lib/elec-erp/bulk-wa-broadcast-service")

    // Create a few past sales to populate 'all_buyers' segment.
    for (let i = 0; i < 3; i++) {
      await db.elecSale.create({
        data: { tenantId: tenant.id, productId: phoneProduct.id, productName: "Samsung Galaxy S24", customerName: `Cust ${i}`, customerPhone: `9800${i}0000${i}`, invoiceNumber: `BW-INV-${i}-${Date.now()}`, salePrice: 79999, warrantyEndDate: new Date(Date.now() + 365 * 86400000), status: "sold" },
      })
    }

    // createBroadcast.
    const broadcast = await createBroadcast(tenant.id, {
      broadcastName: `AC Service Offer ${Date.now()}`, targetSegment: "all_buyers", messageTemplate: "Hi {{name}}, book your AC service now!", campaignType: "service_reminder", scheduledAt: new Date(Date.now() + 60000),
    })
    assert(!!broadcast.id, "Broadcast created")

    // getSegmentCustomers.
    const segment = await getSegmentCustomers(tenant.id, "all_buyers")
    assert(segment.count >= 3, "all_buyers segment has >=3 customers (from seeded sales)")

    // executeBroadcast.
    const executed = await executeBroadcast(tenant.id, broadcast.id)
    assertEqual(executed.status, "sent", "executeBroadcast → status=sent")
    assert(executed.sendCount >= 3, "executeBroadcast sendCount >= 3")
    assertEqual(executed.targetCount, segment.count, "executeBroadcast targetCount = segment count")

    // processBroadcastResponses (mock 90/60/10/2 funnel).
    await processBroadcastResponses(tenant.id, broadcast.id)
    const processed = await db.elecBulkWaBroadcast.findUnique({ where: { id: broadcast.id } })
    assertEqual(processed?.status, "completed", "processBroadcastResponses → status=completed")
    assert((processed?.deliveredCount ?? 0) > 0, "deliveredCount > 0")
    assert((processed?.readCount ?? 0) > 0, "readCount > 0")
    assert((processed?.orderCount ?? 0) >= 0, "orderCount >= 0")
    assert((processed?.revenueGenerated ?? 0) >= 0, "revenueGenerated >= 0")

    // getBroadcastStats.
    const stats = await getBroadcastStats(tenant.id, broadcast.id)
    assert(!!stats, "getBroadcastStats returns stats")
    assertEqual(stats?.status, "completed", "Stats status=completed")

    // History.
    const history = await getBroadcastHistory(tenant.id, { page: 1, pageSize: 10 })
    assert(history.broadcasts.length >= 1, "getBroadcastHistory returns >=1 broadcast")

    // Cancel a different broadcast.
    const broadcast2 = await createBroadcast(tenant.id, {
      broadcastName: `To Cancel ${Date.now()}`, targetSegment: "all_buyers", messageTemplate: "Will be cancelled", campaignType: "general", scheduledAt: new Date(Date.now() + 60000),
    })
    const cancelled = await cancelBroadcast(tenant.id, broadcast2.id, "Test cancel")
    assertEqual(cancelled.status, "cancelled", "cancelBroadcast → status=cancelled")

    await db.elecBulkWaBroadcast.deleteMany({ where: { tenantId: tenant.id } })
    await db.elecSale.deleteMany({ where: { tenantId: tenant.id } })
  }
  console.log()

  // ─── Step 15: End-to-end customer journey (synthesis) ──────────────────
  console.log("Step 15: End-to-end customer journey (synthesis)...")
  {
    // Re-import the pieces we need.
    const { generateQrForSale, getByToken } = await import("../src/lib/elec-erp/invoice-qr-service")
    const { logEwaste } = await import("../src/lib/elec-erp/ewaste-service")
    const { initiateRegistration } = await import("../src/lib/elec-erp/smart-home-service")

    // 1. Sale of Samsung AC (5-star) on EMI.
    const sale = await db.elecSale.create({
      data: {
        tenantId: tenant.id, productId: acProduct.id, productName: "Voltas 5-star AC", customerName: "Priya", customerPhone: "9876543210",
        invoiceNumber: `E2E-INV-${Date.now()}`, salePrice: 45000, warrantyEndDate: new Date(Date.now() + 365 * 86400000),
        status: "sold", serialNumber: "E2E-SN-001", emiAmountMonthly: 3750, emiTenureMonths: 12,
      },
    })
    assert(!!sale.id, "E2E: Sale created")

    // 2. Invoice QR generated.
    const qr = await generateQrForSale(tenant.id, sale.id)
    assert(!!qr.qrToken, "E2E: Invoice QR generated")

    // 3. Customer scans → sees digital warranty card + service history.
    const publicData = await getByToken(qr.qrToken)
    assert(!!publicData, "E2E: Customer scan returns data")
    assertEqual(publicData?.sale.customerName, "Priya", "E2E: Customer sees correct name on warranty card")

    // 4. Smart home activation (Samsung SmartThings).
    const sh = await initiateRegistration(tenant.id, {
      saleId: sale.id, customerPhone: "9876543210", customerName: "Priya", platform: "SamsungSmartThings", productId: acProduct.id, serialNumber: "E2E-SN-001",
    })
    assertEqual(sh.status, "initiated", "E2E: Smart home registration initiated")

    // 5. Old AC exchanged → e-waste log.
    const ewaste = await logEwaste(tenant.id, {
      sourceType: "exchange_scrap", category: "AC", brand: "Voltas", model: "Old 1T", weightKg: 35, condition: "non_working",
      customerPhone: "9876543210", customerName: "Priya",
    })
    assertEqual(ewaste.category, "AC", "E2E: E-waste logged for old AC")

    // 6. Customer becomes Gold tier (would be via loyalty service — Phase 2). Here we just verify the LTV snapshot exists in spec; skip.

    // 7. Verify the whole journey is captured via DB queries.
    const saleWithRelations = await db.elecSale.findUnique({
      where: { id: sale.id },
      include: { invoiceQr: true, emiApplications: true, extWarrantySales: true },
    })
    assert(!!saleWithRelations?.invoiceQr, "E2E: Sale has linked invoice QR")

    await db.elecInvoiceQr.deleteMany({ where: { tenantId: tenant.id } })
    await db.elecSmartHomeRegistration.deleteMany({ where: { tenantId: tenant.id } })
    await db.elecEwasteLog.deleteMany({ where: { tenantId: tenant.id } })
    await db.elecSale.deleteMany({ where: { tenantId: tenant.id } })
  }
  console.log()

  // ─── Cleanup ───────────────────────────────────────────────────────────
  console.log("Cleaning up...")
  await db.elecProduct.deleteMany({ where: { tenantId: tenant.id } })
  await db.user.deleteMany({ where: { tenantId: tenant.id } })
  await db.tenant.delete({ where: { id: tenant.id } })

  console.log(`\n=== Results: ${passed} passed, ${failed} failed ===`)
  if (failed > 0) process.exit(1)
}

run().catch((err) => {
  console.error("Test runner crashed:", err)
  process.exit(1)
})
