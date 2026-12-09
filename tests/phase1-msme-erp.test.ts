// tests/phase1-msme-erp.test.ts
//
// MSME ERP Phase 1 — Catalog + Compliance + Accounting Core test.
// Tests: activity profile + auto-classification, Udyam profile, branch CRUD,
// category tree (4 levels, inheritance), product CRUD + variant + image, service
// catalog with 6 pricing models, price list with 3 discount types, catalog
// search, TDS deduction + challan + return + Form 16A, MSME Samadhaan
// (Form MSME-1 + Form 457 + Section 43B(h) alerts), multi-branch consolidation,
// owner dashboard.
//
// Run via: `bun tests/phase1-msme-erp.test.ts`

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
  console.log("=== MSME ERP Phase 1 — Catalog + Compliance test ===\n")

  // ─── Step 0: seed tenant ──────────────────────────────────────────────
  console.log("Step 0: seed tenant...")
  const tenant = await db.tenant.create({
    data: {
      name: `MSME Test Tenant ${Date.now()}`,
      businessType: "msme",
      msmeSubType: "manufacturing",
      msmeActivityTypes: JSON.stringify(["manufacturing", "trading"]),
      planTier: "professional",
      status: "active",
      profileComplete: true,
    },
  })
  const user = await db.user.create({
    data: {
      tenantId: tenant.id,
      email: `msme-${Date.now()}@test.com`,
      name: "MSME Owner",
      role: "owner",
      hashedPassword: "$2a$10$dummy",
    },
  })
  console.log(`  Seeded MSME tenant ${tenant.id}\n`)

  // ─── Step 1: Activity profile + auto-classification ──────────────────
  console.log("Step 1: Activity profile + auto-classification...")
  {
    const { setActivityProfile, getActivityProfile, computeClassification, getDashboardTabs } = await import("../src/lib/msme-erp/activity-profile-service")

    // Micro: investment ₹50L + turnover ₹3cr
    const micro = setActivityProfile(tenant.id, {
      primaryActivityType: "manufacturing",
      subTypes: ["auto_ancillary"],
      investmentInr: 50_00_000,
      turnoverInr: 3_00_00_000,
      employmentCount: 25,
    })
    assertEqual(computeClassification(50_00_000, 3_00_00_000), "micro", "Investment ₹50L + turnover ₹3cr → micro")

    // Small: investment ₹3cr + turnover ₹15cr
    assertEqual(computeClassification(3_00_00_000, 15_00_00_000), "small", "Investment ₹3cr + turnover ₹15cr → small")

    // Medium: investment ₹25cr + turnover ₹100cr
    assertEqual(computeClassification(25_00_00_000, 100_00_00_000), "medium", "Investment ₹25cr + turnover ₹100cr → medium")

    // Persist + fetch.
    const profile = await micro
    assertEqual(profile.classification, "micro", "Profile saved with classification=micro")
    assertEqual(profile.primaryActivityType, "manufacturing", "Primary activity type saved")
    const fetched = await getActivityProfile(tenant.id)
    assertEqual(fetched?.classification, "micro", "Fetched profile matches")

    // Dashboard tabs for manufacturing.
    const mfgTabs = getDashboardTabs("manufacturing", [])
    assert(mfgTabs.includes("bom"), "Manufacturing tabs include 'bom'")
    assert(mfgTabs.includes("work_orders"), "Manufacturing tabs include 'work_orders'")
    assert(mfgTabs.includes("shop_floor"), "Manufacturing tabs include 'shop_floor'")

    // Dashboard tabs for services.
    const svcTabs = getDashboardTabs("services", [])
    assert(svcTabs.includes("services"), "Services tabs include 'services'")
    assert(svcTabs.includes("service_requests"), "Services tabs include 'service_requests'")
    assert(svcTabs.includes("timesheets"), "Services tabs include 'timesheets'")

    // Dashboard tabs for trading.
    const trdTabs = getDashboardTabs("trading", [])
    assert(trdTabs.includes("products"), "Trading tabs include 'products'")
    assert(trdTabs.includes("price_lists"), "Trading tabs include 'price_lists'")

    // Cleanup.
    await db.msmeActivityProfile.deleteMany({ where: { tenantId: tenant.id } })
  }
  console.log()

  // ─── Step 2: Udyam profile ────────────────────────────────────────────
  console.log("Step 2: Udyam profile...")
  {
    const { setUdyamProfile, getUdyamProfile, verifyUdyamNumber, isValidUdyamFormat } = await import("../src/lib/msme-erp/udyam-service")

    // Valid format check.
    assert(isValidUdyamFormat("UDYAM-MH-00-12345678"), "Valid Udyam format recognized")
    assert(!isValidUdyamFormat("XYZ-123"), "Invalid Udyam format rejected")

    // Set valid profile.
    const profile = await setUdyamProfile(tenant.id, {
      udyamNumber: "UDYAM-MH-00-12345678",
      enterpriseName: "Acme Manufacturing Pvt Ltd",
      activityType: "manufacturing",
      investmentCr: 3,
      turnoverCr: 15,
      employmentCount: 35,
    })
    assertEqual(profile.udyamNumber, "UDYAM-MH-00-12345678", "Udyam number saved")
    assertEqual(profile.classification, "small", "Classification computed (investment ₹3cr + turnover ₹15cr → small)")
    assertEqual(profile.enterpriseName, "Acme Manufacturing Pvt Ltd", "Enterprise name saved")

    // Fetch.
    const fetched = await getUdyamProfile(tenant.id)
    assertEqual(fetched?.udyamNumber, "UDYAM-MH-00-12345678", "Fetched Udyam profile matches")

    // Verify (mock dev mode).
    const verified = await verifyUdyamNumber("UDYAM-MH-00-12345678")
    assertEqual(verified.verified, true, "Verify returns true (dev mock)")

    // Invalid format throws.
    let threw = false
    try {
      await setUdyamProfile(tenant.id, {
        udyamNumber: "XYZ-123",
        enterpriseName: "Bad",
        activityType: "manufacturing",
        investmentCr: 1,
        turnoverCr: 1,
        employmentCount: 1,
      })
    } catch { threw = true }
    assert(threw, "Invalid Udyam number format throws")

    await db.msmeUdyamProfile.deleteMany({ where: { tenantId: tenant.id } })
  }
  console.log()

  // ─── Step 3: Branch CRUD ──────────────────────────────────────────────
  console.log("Step 3: Branch CRUD...")
  {
    const { createBranch, getBranches, updateBranch, deactivateBranch } = await import("../src/lib/msme-erp/branch-service")

    const branch = await createBranch(tenant.id, {
      branchCode: "BR-001",
      name: "Pune Factory",
      branchType: "factory",
      address: "MIDC Pune",
      state: "Maharashtra",
    })
    assertEqual(branch.branchCode, "BR-001", "Branch code saved")
    assertEqual(branch.branchType, "factory", "Branch type saved")
    assertEqual(branch.isActive, true, "Branch is active by default")

    // Duplicate branchCode throws.
    let threw = false
    try {
      await createBranch(tenant.id, { branchCode: "BR-001", name: "Duplicate", branchType: "factory" })
    } catch { threw = true }
    assert(threw, "Duplicate branchCode throws")

    // List branches.
    const branches = await getBranches(tenant.id)
    assertEqual(branches.length, 1, "1 branch in list")

    // Update branch.
    const updated = await updateBranch(tenant.id, branch.id, { contactPerson: "Mr Sharma", contactPhone: "+919876543210" })
    assertEqual(updated.contactPerson, "Mr Sharma", "Branch contactPerson updated")

    // Deactivate.
    await deactivateBranch(tenant.id, branch.id)
    const inactiveBranches = await getBranches(tenant.id)
    assertEqual(inactiveBranches.length, 0, "After deactivate, getBranches (active only) returns 0")

    await db.msmeBranch.deleteMany({ where: { tenantId: tenant.id } })
  }
  console.log()

  // ─── Step 4: Category tree ────────────────────────────────────────────
  console.log("Step 4: Category tree...")
  let banarasiSilkCategoryId: string
  let sareeCategoryId: string
  let textileCategoryId: string
  {
    const { createCategory, getCategoryTree, getCategoryPath, updateCategory, deleteCategory, slugify } = await import("../src/lib/msme-erp/category-service")

    // Auto-slug from name.
    assertEqual(slugify("Banarasi Silk"), "banarasi-silk", "slugify converts 'Banarasi Silk' to 'banarasi-silk'")

    // Create root category.
    const textile = await createCategory(tenant.id, { name: "Textile", slug: "textile", defaultGstRate: 5, defaultHsnCode: "5405", defaultUnitOfMeasure: "piece" })
    assertEqual(textile.level, 1, "Root category level=1")
    assertEqual(textile.defaultHsnCode, "5405", "Root default HSN saved")
    textileCategoryId = textile.id

    // Create subcategory "Saree".
    const saree = await createCategory(tenant.id, { parentId: textile.id, name: "Saree", slug: "saree" })
    assertEqual(saree.level, 2, "Saree level=2")
    sareeCategoryId = saree.id

    // Create sub-sub-category "Banarasi Silk".
    const banarasi = await createCategory(tenant.id, { parentId: saree.id, name: "Banarasi Silk", slug: "banarasi-silk" })
    assertEqual(banarasi.level, 3, "Banarasi Silk level=3")
    banarasiSilkCategoryId = banarasi.id

    // Get the tree.
    const tree = await getCategoryTree(tenant.id)
    assertEqual(tree.length, 1, "Tree has 1 root")
    assertEqual(tree[0].name, "Textile", "Root name = Textile")
    assertEqual(tree[0].children.length, 1, "Textile has 1 child (Saree)")
    assertEqual(tree[0].children[0].name, "Saree", "Child name = Saree")
    assertEqual(tree[0].children[0].children.length, 1, "Saree has 1 child (Banarasi Silk)")

    // Get path.
    const path = await getCategoryPath(tenant.id, banarasi.id)
    assertEqual(path, ["Textile", "Saree", "Banarasi Silk"], "Path from root to Banarasi Silk")

    // Update category.
    const updated = await updateCategory(tenant.id, banarasi.id, { defaultGstRate: 12, defaultHsnCode: "5407" })
    assertEqual(updated.defaultGstRate, 12, "Banarasi Silk default GST updated to 12%")

    // Delete leaf category (no products).
    await deleteCategory(tenant.id, banarasi.id)
    const treeAfter = await getCategoryTree(tenant.id, true)
    const banarasiAfter = treeAfter[0].children[0].children.find((c: any) => c.name === "Banarasi Silk")
    assertEqual(banarasiAfter?.isActive, false, "Banarasi Silk soft-deleted (isActive=false)")

    // Delete category with subcategories throws.
    let threw = false
    try {
      await deleteCategory(tenant.id, textile.id)
    } catch { threw = true }
    assert(threw, "Delete category with subcategories throws")

    // Restore the Banarasi Silk for later tests.
    await db.msmeProductCategory.update({ where: { id: banarasi.id }, data: { isActive: true } })
  }
  console.log()

  // ─── Step 5: Product creation + inheritance ──────────────────────────
  console.log("Step 5: Product creation + inheritance...")
  let banarasiProductId: string
  {
    const { createProduct, getProductDetail, getProducts } = await import("../src/lib/msme-erp/product-service")

    const product = await createProduct(tenant.id, {
      categoryId: banarasiSilkCategoryId,
      name: "Banarasi Saree",
      salePrice: 5000,
      mrp: 5500,
    })
    assert(!!product.id, "Product created")
    assertEqual(product.salePrice, 5000, "Sale price saved")
    // HSN/GST inherited from category (Banarasi Silk default HSN: 5407, GST: 12)
    const detail = await getProductDetail(tenant.id, product.id)
    assertEqual(detail?.hsnCode, "5407", "HSN inherited from category")
    assertEqual(detail?.gstRate, 12, "GST inherited from category")
    assertEqual(detail?.unitOfMeasure, "piece", "Unit inherited from category")

    // Auto-slug from name.
    assertEqual(product.slug, "banarasi-saree", "Auto-slug from name")

    // Duplicate slug throws.
    let threw = false
    try {
      await createProduct(tenant.id, { categoryId: banarasiSilkCategoryId, name: "Banarasi Saree", salePrice: 6000 })
    } catch { threw = true }
    assert(threw, "Duplicate slug throws")

    // Detail returns category path.
    assertEqual(detail?.categoryPath, ["Textile", "Saree", "Banarasi Silk"], "Category path returned")

    // List products (paginated).
    const list = await getProducts(tenant.id, { page: 1, pageSize: 10 })
    assertEqual(list.total, 1, "1 product in list")
    assertEqual(list.products[0].name, "Banarasi Saree", "Product name matches")

    banarasiProductId = product.id
  }
  console.log()

  // ─── Step 6: Product variants ──────────────────────────────────────────
  console.log("Step 6: Product variants...")
  {
    const { createVariant, getVariants, deleteVariant } = await import("../src/lib/msme-erp/product-variant-service")

    const v1 = await createVariant(tenant.id, {
      productId: banarasiProductId,
      variantName: "Red / Large",
      attributesJson: { color: "red", size: "L" },
      salePrice: 5500,
      sortOrder: 1,
    })
    const v2 = await createVariant(tenant.id, {
      productId: banarasiProductId,
      variantName: "Blue / Medium",
      attributesJson: { color: "blue", size: "M" },
      salePrice: 5500,
      sortOrder: 2,
    })
    assert(!!v1.id, "Variant 1 created")
    assert(!!v2.id, "Variant 2 created")

    const variants = await getVariants(tenant.id, banarasiProductId)
    assertEqual(variants.length, 2, "2 variants listed")
    assertEqual(variants[0].variantName, "Red / Large", "First variant (sortOrder=1)")
    assertEqual(variants[1].variantName, "Blue / Medium", "Second variant (sortOrder=2)")

    // Delete variant with no stock (variant has no InventoryItem linked → safe).
    await deleteVariant(tenant.id, v1.id)
    const afterDelete = await getVariants(tenant.id, banarasiProductId)
    assertEqual(afterDelete.length, 1, "After delete, 1 variant remains")
  }
  console.log()

  // ─── Step 7: Product images ────────────────────────────────────────────
  console.log("Step 7: Product images...")
  {
    const { addImage, getImages, setPrimaryImage } = await import("../src/lib/msme-erp/product-image-service")

    const img1 = await addImage(tenant.id, {
      productId: banarasiProductId,
      imageUrl: "https://cdn.example.com/img1.jpg",
      altText: "Front view",
      sortOrder: 1,
      isPrimary: true,
    })
    const img2 = await addImage(tenant.id, {
      productId: banarasiProductId,
      imageUrl: "https://cdn.example.com/img2.jpg",
      altText: "Back view",
      sortOrder: 2,
      isPrimary: false,
    })

    // Adding img2 with isPrimary=false should NOT demote img1.
    const images = await getImages(tenant.id, banarasiProductId)
    assertEqual(images.length, 2, "2 images")
    assertEqual(images[0].isPrimary, true, "img1 is primary")
    assertEqual(images[1].isPrimary, false, "img2 is not primary")

    // setPrimaryImage promotes img2 + demotes img1.
    await setPrimaryImage(tenant.id, banarasiProductId, img2.id)
    const imagesAfter = await getImages(tenant.id, banarasiProductId)
    assertEqual(imagesAfter[0].isPrimary, true, "After setPrimaryImage, img2 is primary")
    assertEqual(imagesAfter[1].isPrimary, false, "After setPrimaryImage, img1 is demoted")

    // Add another image with isPrimary=true should demote existing primary.
    const img3 = await addImage(tenant.id, {
      productId: banarasiProductId,
      imageUrl: "https://cdn.example.com/img3.jpg",
      altText: "Detail view",
      sortOrder: 3,
      isPrimary: true,
    })
    const imagesAfter3 = await getImages(tenant.id, banarasiProductId)
    const primaryCount = imagesAfter3.filter((i: any) => i.isPrimary).length
    assertEqual(primaryCount, 1, "Only 1 primary image after add with isPrimary=true")
    const newPrimary = imagesAfter3.find((i: any) => i.isPrimary)
    assertEqual(newPrimary?.id, img3.id, "Newly added image is the primary")

    await db.msmeProductImage.deleteMany({ where: { tenantId: tenant.id } })
  }
  console.log()

  // ─── Step 8: Service catalog ──────────────────────────────────────────
  console.log("Step 8: Service catalog...")
  let webDevServiceId: string
  {
    const { createService, getServiceDetail, updateService } = await import("../src/lib/msme-erp/service-catalog-service")

    // Create an "IT Services" category for the service.
    const { createCategory } = await import("../src/lib/msme-erp/category-service")
    const itServicesCat = await createCategory(tenant.id, { name: "IT Services", slug: "it-services", defaultGstRate: 18 })

    const svc1 = await createService(tenant.id, {
      categoryId: itServicesCat.id,
      name: "Web Development",
      pricingModel: "per_project",
      defaultPrice: 50000,
      sacCode: "9983",
      gstRate: 18,
      isBookable: false,
    })
    assert(!!svc1.id, "Web Development service created")
    assertEqual(svc1.pricingModel, "per_project", "Pricing model = per_project")
    assertEqual(svc1.defaultPrice, 50000, "Default price = 50000")
    webDevServiceId = svc1.id

    const svc2 = await createService(tenant.id, {
      categoryId: itServicesCat.id,
      name: "Python Training",
      pricingModel: "per_day",
      defaultPrice: 2000,
      defaultDurationMinutes: 480,
      slaResponseTimeMins: 60,
      isBookable: true,
    })
    assertEqual(svc2.pricingModel, "per_day", "Python Training pricing model = per_day")
    assertEqual(svc2.isBookable, true, "Python Training is bookable")

    // Invalid pricingModel throws.
    let threw = false
    try {
      await createService(tenant.id, {
        categoryId: itServicesCat.id,
        name: "Bad Service",
        pricingModel: "invalid_model" as any,
        defaultPrice: 100,
      })
    } catch { threw = true }
    assert(threw, "Invalid pricingModel throws")

    // Get detail.
    const detail = await getServiceDetail(tenant.id, svc1.id)
    assertEqual(detail?.name, "Web Development", "Service detail returned")

    // Update service to set isBookable=true.
    const updated = await updateService(tenant.id, svc1.id, { isBookable: true, defaultDurationMinutes: 480 })
    assertEqual(updated.isBookable, true, "Web Development updated to be bookable")
  }
  console.log()

  // ─── Step 9: Price list ────────────────────────────────────────────────
  console.log("Step 9: Price list with 3 discount types...")
  {
    const { createPriceList, getPriceLists, getActivePriceFor, expirePriceList } = await import("../src/lib/msme-erp/price-list-service")

    // Percentage discount: 10% off for wholesale, minOrderQty=10
    const wholesale = await createPriceList(tenant.id, {
      productId: banarasiProductId,
      name: "Wholesale",
      customerSegment: "wholesale",
      effectiveFrom: new Date(),
      discountType: "percentage",
      discountValue: 10,
      minOrderQty: 10,
    })
    // computedPrice = 5000 × 0.9 = 4500
    assertEqual(wholesale.computedPrice, 4500, "Wholesale 10% off → computedPrice = 4500")

    // Flat amount discount: ₹500 off for festival
    const festival = await createPriceList(tenant.id, {
      productId: banarasiProductId,
      name: "Festival Special",
      customerSegment: "festival",
      effectiveFrom: new Date(),
      discountType: "flat_amount",
      discountValue: 500,
    })
    // computedPrice = 5000 - 500 = 4500
    assertEqual(festival.computedPrice, 4500, "Festival ₹500 off → computedPrice = 4500")

    // Override price: ₹4000 for B2B
    const b2b = await createPriceList(tenant.id, {
      productId: banarasiProductId,
      name: "B2B Override",
      customerSegment: "b2b_reseller",
      effectiveFrom: new Date(),
      discountType: "override_price",
      discountValue: 4000,
    })
    // computedPrice = 4000
    assertEqual(b2b.computedPrice, 4000, "B2B override ₹4000 → computedPrice = 4000")

    // getActivePriceFor with qty >= minOrderQty → returns wholesale price (4500).
    const price1 = await getActivePriceFor(tenant.id, {
      productId: banarasiProductId,
      customerSegment: "wholesale",
      qty: 15,
    })
    assertEqual(price1.price, 4500, "getActivePriceFor wholesale qty=15 → 4500")
    assertEqual(price1.source, "price_list", "Source = price_list")

    // getActivePriceFor with qty < minOrderQty → falls back to salePrice (5000).
    const price2 = await getActivePriceFor(tenant.id, {
      productId: banarasiProductId,
      customerSegment: "wholesale",
      qty: 5,
    })
    assertEqual(price2.price, 5000, "getActivePriceFor wholesale qty=5 → 5000 (fallback to salePrice)")
    assertEqual(price2.source, "base", "Source = base (fallback)")

    // Expire price list.
    await expirePriceList(tenant.id, wholesale.id)
    const expiredPrice = await getActivePriceFor(tenant.id, {
      productId: banarasiProductId,
      customerSegment: "wholesale",
      qty: 15,
    })
    assertEqual(expiredPrice.price, 5000, "After expire, wholesale falls back to salePrice (5000)")

    await db.msmePriceList.deleteMany({ where: { tenantId: tenant.id } })
  }
  console.log()

  // ─── Step 10: Catalog search ─────────────────────────────────────────
  console.log("Step 10: Catalog search...")
  {
    const { searchCatalog, searchSuggestions, getCategoryFacets } = await import("../src/lib/msme-erp/catalog-search-service")

    // Search by name "saree".
    const result = await searchCatalog(tenant.id, { search: "saree", page: 1, pageSize: 10 })
    assertEqual(result.total, 1, "Search 'saree' returns 1 result")
    assertEqual(result.results[0].name, "Banarasi Saree", "Search result name = Banarasi Saree")
    assertEqual(result.results[0].type, "product", "Result type = product")

    // Search by category ID.
    const catResult = await searchCatalog(tenant.id, { categoryId: banarasiSilkCategoryId, page: 1, pageSize: 10 })
    assertEqual(catResult.total, 1, "Category filter returns 1 result")

    // Search with price range.
    const priceResult = await searchCatalog(tenant.id, { priceMin: 4000, priceMax: 6000, page: 1, pageSize: 10 })
    assertEqual(priceResult.total, 1, "Price range 4000-6000 returns 1 product")

    // Search with price range too low — no results.
    const noResult = await searchCatalog(tenant.id, { priceMin: 6000, priceMax: 10000, page: 1, pageSize: 10 })
    assertEqual(noResult.total, 0, "Price range 6000-10000 returns 0 products")

    // Search suggestions.
    const suggestions = await searchSuggestions(tenant.id, "ban", 5)
    assertEqual(suggestions.length, 1, "Suggestions for 'ban' returns 1")
    assertEqual(suggestions[0].name, "Banarasi Saree", "Suggestion name = Banarasi Saree")

    // Category facets.
    const facets = await getCategoryFacets(tenant.id)
    assert(facets.length >= 2, "Facets returns at least 2 categories (Textile + IT Services)")
  }
  console.log()

  // ─── Step 11: TDS deduction + return ──────────────────────────────────
  console.log("Step 11: TDS deduction + challan + return...")
  {
    const { deductTds, getTdsChallans, prepareTdsReturn, fileTdsReturn, getTdsSectionRates } = await import("../src/lib/msme-erp/tds-service")

    // Get section rates.
    const rates = getTdsSectionRates()
    assert(!!rates["194C"], "TDS section 194C present")
    assertEqual(rates["194C"].ratePct, 1, "194C rate = 1%")

    // Deduct TDS for ₹100,000 contract payment (194C @ 1%).
    const challan = await deductTds(tenant.id, {
      sectionCode: "194C",
      deducteeName: "Sub-contractor ABC",
      amountPaid: 100000,
    })
    assertEqual(challan.tdsAmount, 1000, "TDS @ 1% on ₹100,000 = ₹1000")
    assertEqual(challan.sectionCode, "194C", "Section code = 194C")
    assertEqual(challan.status, "draft", "Challan status = draft")

    // Get challans list.
    const challans = await getTdsChallans(tenant.id, {})
    assertEqual(challans.length, 1, "1 challan in list")

    // Prepare TDS return for Q3 FY 2026-27, returnType=26Q (Oct-Dec 2026 includes today).
    const ret = await prepareTdsReturn(tenant.id, {
      returnType: "26Q",
      quarter: 3,
      fy: "2026-27",
    })
    assertEqual(ret.returnType, "26Q", "Return type = 26Q")
    assertEqual(ret.quarter, 3, "Quarter = 3")
    assertEqual(ret.totalDeductees, 1, "1 deductee in the return")
    assertEqual(ret.totalTds, 1000, "Total TDS = ₹1000")
    assertEqual(ret.status, "draft", "Return status = draft")

    // File the return.
    const filed = await fileTdsReturn(tenant.id, ret.id)
    assertEqual(filed.status, "filed", "Return status = filed")
    assert(!!filed.ackNumber, "Ack number generated")

    // Re-file throws (already filed).
    let threw = false
    try {
      await fileTdsReturn(tenant.id, ret.id)
    } catch { threw = true }
    assert(threw, "Re-filing an already-filed return throws")

    await db.msmeTdsReturn.deleteMany({ where: { tenantId: tenant.id } })
    await db.msmeTdsChallan.deleteMany({ where: { tenantId: tenant.id } })
  }
  console.log()

  // ─── Step 12: MSME Samadhaan ──────────────────────────────────────────
  console.log("Step 12: MSME Samadhaan...")
  {
    const { checkDelayedPayments, checkDelayedReceipts, createForm457, createFormMsme1, checkSection43BhAlert, fileFiling } = await import("../src/lib/msme-erp/samadhaan-service")

    // Create a customer invoice with dueAt = 60 days ago + unpaid.
    const oldDueDate = new Date(Date.now() - 60 * 24 * 60 * 60 * 1000)
    const invoice = await db.universalInvoice.create({
      data: {
        tenantId: tenant.id,
        invoiceNumber: `INV-TEST-${Date.now()}`,
        kind: "invoice",
        customerName: "Acme Corp Buyer",
        customerPhone: "+919999999999",
        status: "sent",
        paymentStatus: "unpaid",
        subtotalProducts: 100000,
        grandTotal: 100000,
        issuedAt: new Date(Date.now() - 90 * 24 * 60 * 60 * 1000),
        dueAt: oldDueDate,
        paidAmount: 0,
        balanceDue: 100000,
      },
    })

    // Check delayed receipts.
    const delayedReceipts = await checkDelayedReceipts(tenant.id, new Date())
    const found = delayedReceipts.find((r: any) => r.invoiceId === invoice.id)
    assert(!!found, "Delayed receipt detected for the unpaid invoice")
    assertEqual(found?.delayDays, 60, "Delay days = 60")
    assert(found!.compoundInterest > 0, "Compound interest computed (>0)")
    assert(found!.totalClaim > 100000, "Total claim > invoice amount (100000 + interest)")

    // Create Form 457 for this invoice.
    const form457 = await createForm457(tenant.id, { referenceInvoiceId: invoice.id })
    assertEqual(form457.filing.filingType, "form_457", "Filing type = form_457")
    assertEqual(form457.filing.invoiceAmount, 100000, "Invoice amount = 100000")
    assert(form457.filing.interestAmount! > 0, "Interest amount computed (>0)")
    assert(form457.filing.totalClaim! > 100000, "Total claim > invoice amount")

    // Create a supplier Bill with dueDate = 60 days ago + unpaid (for Form MSME-1).
    const oldDueDateForBill = new Date(Date.now() - 60 * 24 * 60 * 60 * 1000)
    const supplier = await db.supplier.create({
      data: { tenantId: tenant.id, businessName: "Sub-contractor ABC" },
    })
    const bill = await db.bill.create({
      data: {
        tenantId: tenant.id,
        supplierId: supplier.id,
        billDate: new Date(Date.now() - 90 * 24 * 60 * 60 * 1000),
        dueDate: oldDueDateForBill,
        items: "[]",
        subtotal: 0,
        totalAmount: 50000,
        paymentStatus: "unpaid",
      },
    })

    // Check delayed payments.
    const delayedPayments = await checkDelayedPayments(tenant.id, new Date())
    const foundBill = delayedPayments.find((b: any) => b.billId === bill.id)
    assert(!!foundBill, "Delayed payment detected for the unpaid bill")
    assertEqual(foundBill?.delayDays, 60, "Bill delay days = 60")

    // Create Form MSME-1 for period oct-mar FY 2026-27 (bill dated 90 days ago = July 2026, but
    // the bill's dueDate is 60 days ago which is the date we use for the alert. Form MSME-1
    // aggregates by billDate in the period; for the test, we use oct-mar FY 2026-27 which
    // includes today's bill payments delayed from previous months).
    const formMsme1 = await createFormMsme1(tenant.id, { period: "oct-mar", fy: "2026-27" })
    assertEqual(formMsme1.filing.filingType, "form_msme1", "Filing type = form_msme1")
    assert(formMsme1.delayedPaymentsCount >= 1, "At least 1 delayed payment aggregated")

    // Section 43B(h) alert.
    const alerts = await checkSection43BhAlert(tenant.id)
    assert(alerts.length >= 1, "At least 1 Section 43B(h) alert")
    assert(alerts[0].message.includes("43B(h)"), "Alert message mentions 43B(h)")

    // File the Form 457.
    const filedF457 = await fileFiling(tenant.id, form457.filing.id)
    assertEqual(filedF457.status, "filed", "Form 457 filed")
    assert(!!filedF457.ackNumber, "Ack number generated for Form 457")

    // Cleanup.
    await db.msmeSamadhaanFiling.deleteMany({ where: { tenantId: tenant.id } })
    await db.universalInvoice.deleteMany({ where: { id: invoice.id } })
    await db.bill.deleteMany({ where: { id: bill.id } })
    await db.supplier.deleteMany({ where: { id: supplier.id } })
  }
  console.log()

  // ─── Step 13: Multi-branch consolidation ──────────────────────────────
  console.log("Step 13: Multi-branch consolidation...")
  {
    const { getConsolidatedPnl, getConsolidatedInventory } = await import("../src/lib/msme-erp/multi-branch-consolidation-service")

    // Create 2 branches.
    const { createBranch } = await import("../src/lib/msme-erp/branch-service")
    const br1 = await createBranch(tenant.id, { branchCode: "BR-PN", name: "Pune Factory", branchType: "factory", state: "Maharashtra" })
    const br2 = await createBranch(tenant.id, { branchCode: "BR-MU", name: "Mumbai Sales", branchType: "sales_office", state: "Maharashtra" })

    // Create some invoices + bills + expenses in the last 30 days.
    const today = new Date()
    const startDate = new Date(today)
    startDate.setDate(today.getDate() - 30)
    const endDate = today

    await db.universalInvoice.create({
      data: {
        tenantId: tenant.id,
        invoiceNumber: `CONS-INV-${Date.now()}-1`,
        kind: "invoice",
        customerName: "Customer A",
        subtotalProducts: 100000,
        grandTotal: 100000,
        issuedAt: today,
        status: "sent",
        paymentStatus: "unpaid",
      },
    })
    await db.universalInvoice.create({
      data: {
        tenantId: tenant.id,
        invoiceNumber: `CONS-INV-${Date.now()}-2`,
        kind: "invoice",
        customerName: "Customer B",
        subtotalProducts: 50000,
        grandTotal: 50000,
        issuedAt: today,
        status: "sent",
        paymentStatus: "unpaid",
      },
    })

    // Get consolidated P&L.
    const pnl = await getConsolidatedPnl(tenant.id, { startDate, endDate })
    assertEqual(pnl.revenue, 150000, "Consolidated revenue = 150000 (100000 + 50000)")
    assert(pnl.byBranch.length >= 2, "P&L by branch has at least 2 branches")

    // Get consolidated inventory.
    const inv = await getConsolidatedInventory(tenant.id, {})
    assert(typeof inv.totalStock === "number", "Consolidated inventory totalStock is a number")
    assert(inv.byBranch.length >= 2, "Inventory by branch has at least 2 branches")

    // Cleanup.
    await db.universalInvoice.deleteMany({ where: { tenantId: tenant.id, invoiceNumber: { contains: "CONS-INV-" } } })
    await db.msmeBranch.deleteMany({ where: { tenantId: tenant.id } })
  }
  console.log()

  // ─── Step 14: Owner dashboard ──────────────────────────────────────────
  console.log("Step 14: Owner dashboard...")
  {
    const { getOwnerDashboard } = await import("../src/lib/msme-erp/owner-dashboard-service")

    // Create today's invoice + payment + expense.
    const today = new Date()
    const todayInv = await db.universalInvoice.create({
      data: {
        tenantId: tenant.id,
        invoiceNumber: `DASH-INV-${Date.now()}`,
        kind: "invoice",
        customerName: "Today Customer",
        subtotalProducts: 10000,
        grandTotal: 10000,
        issuedAt: today,
        status: "sent",
        paymentStatus: "paid",
      },
    })
    await db.universalPayment.create({
      data: {
        tenantId: tenant.id,
        invoiceId: todayInv.id,
        amount: 10000,
        method: "upi",
        paymentDate: today,
        status: "captured",
      },
    })

    const dashboard = await getOwnerDashboard(tenant.id, today)
    assertEqual(dashboard.todaySales, 10000, "Today's sales = 10000")
    assertEqual(dashboard.todayCollections, 10000, "Today's collections = 10000")
    assert(typeof dashboard.debtorAgingSummary === "object", "Debtor aging summary is an object")
    assert(dashboard.debtorAgingSummary["0-30"] !== undefined || dashboard.debtorAgingSummary["0-30"] === 0, "Debtor aging summary has '0-30' bucket")
    assert(Array.isArray(dashboard.top5SkusSoldToday), "Top 5 SKUs is an array")
    assert(Array.isArray(dashboard.lowStockAlerts), "Low stock alerts is an array")
    assert(Array.isArray(dashboard.festivalsInNext30Days), "Festivals in next 30 days is an array")

    // Cleanup.
    await db.universalPayment.deleteMany({ where: { tenantId: tenant.id, paymentDate: { gte: today } } })
    await db.universalInvoice.deleteMany({ where: { tenantId: tenant.id, invoiceNumber: { contains: "DASH-INV-" } } })
  }
  console.log()

  // ─── Cleanup tenant ────────────────────────────────────────────────────
  console.log("Cleanup...")
  await db.msmeProductImage.deleteMany({ where: { tenantId: tenant.id } })
  await db.msmeProductVariant.deleteMany({ where: { tenantId: tenant.id } })
  await db.msmePriceList.deleteMany({ where: { tenantId: tenant.id } })
  await db.msmeProduct.deleteMany({ where: { tenantId: tenant.id } })
  await db.msmeService.deleteMany({ where: { tenantId: tenant.id } })
  await db.msmeProductCategory.deleteMany({ where: { tenantId: tenant.id } })
  await db.msmeBranch.deleteMany({ where: { tenantId: tenant.id } })
  await db.msmeUdyamProfile.deleteMany({ where: { tenantId: tenant.id } })
  await db.msmeActivityProfile.deleteMany({ where: { tenantId: tenant.id } })
  await db.user.deleteMany({ where: { tenantId: tenant.id } })
  await db.tenant.deleteMany({ where: { id: tenant.id } })
  console.log("  Cleanup complete.\n")

  console.log("=== MSME ERP Phase 1 — Catalog + Compliance test complete ===")
  console.log(`\nTotal: ${passed} passed, ${failed} failed`)
  process.exit(failed > 0 ? 1 : 0)
}

run().catch((err) => {
  console.error("FATAL:", err)
  process.exit(1)
})
