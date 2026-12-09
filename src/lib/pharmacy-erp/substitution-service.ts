// substitution-service.ts — generic substitution suggestions.
//
// P3 Pharmacy ERP Phase 2: suggests generic equivalents to branded drugs,
// showing the savings. Uses the `genericEquivalentId` field on MedDrug
// (self-referencing). Also checks Jan Aushadhi equivalents.

import { db } from "../db"

export interface SubstitutionResult {
  brandedDrugName: string
  brandedMrp: number
  genericDrugName: string
  genericMrp: number
  savings: number
  savingsPercent: number
  janAushadhiAvailable: boolean
}

/**
 * Suggest a generic substitute for a branded drug.
 * Returns the generic equivalent (if `genericEquivalentId` is set) with
 * the savings calculation (MRP difference).
 *
 * @returns null if no generic equivalent is linked
 */
export async function suggestGenericSubstitute(drugId: string): Promise<SubstitutionResult | null> {
  const drug = await db.medDrug.findUnique({
    where: { id: drugId },
    select: { id: true, name: true, mrp: true, genericEquivalentId: true, genericName: true },
  })
  if (!drug || !drug.genericEquivalentId) return null

  const generic = await db.medDrug.findUnique({
    where: { id: drug.genericEquivalentId },
    select: { name: true, mrp: true, genericName: true },
  })
  if (!generic) return null

  const brandedMrp = drug.mrp || 0
  const genericMrp = generic.mrp || 0
  const savings = brandedMrp - genericMrp
  const savingsPercent = brandedMrp > 0 ? Math.round((savings / brandedMrp) * 100) : 0

  // Check Jan Aushadhi availability.
  const janAushadhiAvailable = await getJanAushadhiEquivalent(drug.name)

  return {
    brandedDrugName: drug.name,
    brandedMrp,
    genericDrugName: generic.name,
    genericMrp,
    savings,
    savingsPercent,
    janAushadhiAvailable: janAushadhiAvailable.available,
  }
}

/**
 * Check if a Jan Aushadhi generic equivalent is available for a drug.
 * Jan Aushadhi generics are ~64.65% cheaper than branded equivalents.
 *
 * Uses a pre-loaded mapping of common branded → Jan Aushadhi names.
 * In production, this would query the Jan Aushadhi API or a local DB.
 */
export async function getJanAushadhiEquivalent(drugName: string): Promise<{ available: boolean; genericName?: string; price?: number }> {
  // Common Jan Aushadhi equivalents (pre-loaded mapping).
  const janAushadhiMap: Record<string, { genericName: string; price: number }> = {
    "crocin": { genericName: "Paracetamol 500mg (Jan Aushadhi)", price: 2 },
    "calpol": { genericName: "Paracetamol 500mg (Jan Aushadhi)", price: 2 },
    "dolo": { genericName: "Paracetamol 650mg (Jan Aushadhi)", price: 3 },
    "azithromycin": { genericName: "Azithromycin 500mg (Jan Aushadhi)", price: 15 },
    "amoxicillin": { genericName: "Amoxicillin 500mg (Jan Aushadhi)", price: 12 },
    "metformin": { genericName: "Metformin 500mg (Jan Aushadhi)", price: 5 },
    "atorvastatin": { genericName: "Atorvastatin 10mg (Jan Aushadhi)", price: 8 },
    "telmisartan": { genericName: "Telmisartan 40mg (Jan Aushadhi)", price: 5 },
    "amlodipine": { genericName: "Amlodipine 5mg (Jan Aushadhi)", price: 4 },
    "omeprazole": { genericName: "Omeprazole 20mg (Jan Aushadhi)", price: 5 },
    "ranitidine": { genericName: "Ranitidine 150mg (Jan Aushadhi)", price: 3 },
    "cetirizine": { genericName: "Cetirizine 10mg (Jan Aushadhi)", price: 2 },
    "ibuprofen": { genericName: "Ibuprofen 400mg (Jan Aushadhi)", price: 3 },
    "diclofenac": { genericName: "Diclofenac 50mg (Jan Aushadhi)", price: 4 },
    "metoprolol": { genericName: "Metoprolol 50mg (Jan Aushadhi)", price: 6 },
  }

  const drugLower = drugName.toLowerCase()
  for (const [brand, info] of Object.entries(janAushadhiMap)) {
    if (drugLower.includes(brand) || brand.includes(drugLower)) {
      return { available: true, genericName: info.genericName, price: info.price }
    }
  }

  return { available: false }
}
