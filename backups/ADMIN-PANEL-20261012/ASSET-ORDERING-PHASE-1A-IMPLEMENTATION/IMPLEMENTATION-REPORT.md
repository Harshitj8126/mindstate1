# Phase 1A — ASSET Ordering Flow — Data Models + Refund Policy + Grievance Officer + Listing Extensions
## Implementation Report

> **Task ID:** ASSET-ORDERING-PHASE-1A-IMPL-20261015
> **Status:** ✅ Complete
> **Tests:** 86 assertions (64 refund policy + 22 grievance officer), all pass
> **Lint:** 0 errors
> **Migration:** 230 tenants seeded with per-vertical default refund policies + 27 listings backfilled with sellingPrice = price

## Files Created (10)
1. `src/lib/refund-policy-service.ts` — Refund policy engine (CRUD + seedDefaultPoliciesForTenant + getEffectivePolicyForListing + snapshotPolicy)
2. `src/lib/grievance-officer-service.ts` — Grievance officer config (setGrievanceOfficer + getGrievanceOfficer + displayOnStorefront + getGrievanceOfficerBySlug)
3. `src/app/api/v1/refund-policies/route.ts` — Tenant list + create
4. `src/app/api/v1/refund-policies/[id]/route.ts` — Tenant detail + update + delete
5. `src/app/api/v1/refund-policies/[id]/set-default/route.ts` — Set default
6. `src/app/api/v1/refund-policies/listing/[listingId]/route.ts` — Public listing policy
7. `src/app/api/v1/admin/refund-policies/route.ts` — Admin list + create
8. `src/app/api/v1/admin/refund-policies/[id]/route.ts` — Admin detail + update + delete
9. `src/app/api/v1/admin/refund-policies/[id]/set-default/route.ts` — Admin set default
10. `src/app/api/v1/grievance-officer/route.ts` + `[slug]/route.ts` — Tenant + public grievance officer
11. `src/app/admin/refund-policies/page.tsx` — Admin refund policies UI
12. `prisma/seed-refund-policies.ts` — Migration script
13. `tests/refund-policy.test.ts` — 64 assertions
14. `tests/grievance-officer.test.ts` — 22 assertions

## Files Modified (5)
1. `prisma/schema.prisma` — 5 new models + AssetListing +26 fields + AssetStorefront +3 + TenantPaymentConfig +3 + Tenant +2 reverse relations + AssetConsumer +2 reverse relations
2. `src/lib/admin/rbac-service.ts` — Added "refund_policies" section + RBAC matrix for all 7 roles
3. `src/app/admin/layout.tsx` — Added "Refund Policies" sidebar entry
4. `src/app/api/v1/auth/signup/route.ts` — Hooked seedDefaultPoliciesForTenant into signup
5. `package.json` — Added db:seed:refund-policies script

## Schema Changes (5 new models)
1. `RefundPolicy` — per-tenant refund policy library (6 archetypes, returnWindowDays, restockingFee, refundMethod)
2. `GrievanceOfficer` — per-tenant compliance officer config (name, email, phone, SLA)
3. `DeliveryAddress` — consumer's saved addresses for checkout
4. `ConsumerWallet` — store credit wallet (schema only, service in Phase 5)
5. `WalletTransaction` — wallet ledger (schema only, service in Phase 5)

## Extended Models
- `AssetListing` +26 commerce fields (mrp, sellingPrice, discountPct, hsnCode, gstRate, quantityInStock, variantsJson, refundPolicyId, fulfillmentModesJson, countryOfOrigin, manufacturerName, warrantyMonths, etc.)
- `AssetStorefront` +3 (latitude, longitude, grievanceOfficerId)
- `TenantPaymentConfig` +3 (settlementBankAccount, settlementIfsc, routeLinked)
- `Tenant` +2 reverse relations (refundPolicies, grievanceOfficers)
- `AssetConsumer` +2 reverse relations (deliveryAddresses, wallet)
