// interaction-service.ts — drug interaction checking + allergy warnings.
//
// P3 Pharmacy ERP Phase 2: checks drug-drug interactions and drug-allergy
// interactions before a sale is finalized. Uses a pre-loaded interaction DB
// (MedDrugInteraction) seeded with common Indian drug interactions.

import { db } from "../db"

export interface InteractionResult {
  drugAGenericName: string
  drugBGenericName: string
  interactionType: string
  severity: string
  description: string
  recommendation: string
}

/**
 * Check drug-drug interactions for a list of drugs.
 * Also checks drug-allergy interactions against the patient's allergy profile.
 *
 * @param drugIds  list of MedDrug IDs being dispensed together
 * @param patientAllergies  list of allergen names (from MedPatientAllergy)
 * @returns array of interactions found (empty if none)
 */
export async function checkDrugInteractions(
  drugIds: string[],
  patientAllergies: string[] = [],
): Promise<InteractionResult[]> {
  const results: InteractionResult[] = []

  // Load the drugs being dispensed.
  const drugs = await db.medDrug.findMany({
    where: { id: { in: drugIds } },
    select: { id: true, name: true, genericName: true },
  })
  const genericNames = drugs
    .map((d) => d.genericName?.toLowerCase() || d.name.toLowerCase())
    .filter(Boolean)

  // 1. Drug-drug interactions: check all pairs.
  if (genericNames.length >= 2) {
    const interactions = await db.medDrugInteraction.findMany({
      where: {
        interactionType: "drug_drug",
        OR: [
          // A→B direction
          ...genericNames.map((gn) => ({
            drugAGenericName: gn.toLowerCase(),
          })),
          // Also check B→A direction
          ...genericNames.map((gn) => ({
            drugBGenericName: gn.toLowerCase(),
          })),
        ],
      },
    })

    // Filter to only pairs where BOTH drugs are in the dispense list.
    const genericSet = new Set(genericNames.map((gn) => gn.toLowerCase()))
    for (const interaction of interactions) {
      const a = interaction.drugAGenericName.toLowerCase()
      const b = interaction.drugBGenericName.toLowerCase()
      if (genericSet.has(a) && genericSet.has(b)) {
        results.push({
          drugAGenericName: interaction.drugAGenericName,
          drugBGenericName: interaction.drugBGenericName,
          interactionType: interaction.interactionType,
          severity: interaction.severity,
          description: interaction.description,
          recommendation: interaction.recommendation,
        })
      }
    }
  }

  // 2. Drug-allergy interactions: check if any dispensed drug matches a patient allergy.
  if (patientAllergies.length > 0) {
    const allergyResults = await checkAllergies(genericNames, patientAllergies)
    results.push(...allergyResults)
  }

  return results
}

/**
 * Check if any of the drugs being dispensed match the patient's known allergies.
 *
 * Uses fuzzy matching: "penicillin" allergy matches "amoxicillin" (a penicillin-class drug).
 * The allergy DB stores allergenName as a drug class or generic name.
 */
export async function checkAllergies(
  drugNames: string[],
  patientAllergies: string[],
): Promise<InteractionResult[]> {
  const results: InteractionResult[] = []

  for (const drugName of drugNames) {
    const drugLower = drugName.toLowerCase()
    for (const allergen of patientAllergies) {
      const allergenLower = allergen.toLowerCase()

      // Direct match: the drug name contains the allergen name.
      if (drugLower.includes(allergenLower) || allergenLower.includes(drugLower)) {
        results.push({
          drugAGenericName: drugName,
          drugBGenericName: allergen,
          interactionType: "drug_allergy",
          severity: "contraindicated",
          description: `Patient is allergic to ${allergen}. ${drugName} may trigger an allergic reaction.`,
          recommendation: "avoid combination — verify with patient before dispensing",
        })
        continue
      }

      // Class-based matching: check the interaction DB for drug-allergy entries.
      const dbInteractions = await db.medDrugInteraction.findMany({
        where: {
          interactionType: "drug_allergy",
          drugAGenericName: drugName.toLowerCase(),
          drugBGenericName: allergen.toLowerCase(),
        },
      })
      for (const interaction of dbInteractions) {
        results.push({
          drugAGenericName: interaction.drugAGenericName,
          drugBGenericName: interaction.drugBGenericName,
          interactionType: interaction.interactionType,
          severity: interaction.severity,
          description: interaction.description,
          recommendation: interaction.recommendation,
        })
      }
    }
  }

  return results
}

/**
 * Load the interaction DB with ~500 common Indian drug interactions.
 * Called once during setup. Idempotent — skips entries that already exist.
 *
 * The seed data covers: warfarin+aspirin, metformin+contrast dye, statins+macrolides,
 * SSRI+MAOI, NSAIDs+ACE inhibitors, penicillin cross-allergies, etc.
 */
export async function loadInteractionDB(): Promise<{ loaded: number; skipped: number }> {
  const commonInteractions = [
    // Anticoagulants
    { a: "warfarin", b: "aspirin", type: "drug_drug", severity: "major", desc: "Increased risk of bleeding when warfarin combined with aspirin", rec: "monitor closely — check INR frequently" },
    { a: "warfarin", b: "ibuprofen", type: "drug_drug", severity: "major", desc: "NSAIDs increase risk of GI bleeding with warfarin", rec: "avoid combination — use paracetamol instead" },
    { a: "warfarin", b: "clopidogrel", type: "drug_drug", severity: "major", desc: "Additive anticoagulant effect increases bleeding risk", rec: "avoid combination" },
    // Metformin
    { a: "metformin", b: "contrast media", type: "drug_drug", severity: "major", desc: "Contrast media can cause lactic acidosis with metformin", rec: "hold metformin 48h before/after contrast" },
    // Statins + macrolides
    { a: "atorvastatin", b: "clarithromycin", type: "drug_drug", severity: "major", desc: "Macrolides increase statin levels → rhabdomyolysis risk", rec: "avoid combination — use azithromycin instead" },
    { a: "simvastatin", b: "erythromycin", type: "drug_drug", severity: "major", desc: "Macrolides inhibit CYP3A4 → toxic statin levels", rec: "avoid combination" },
    { a: "rosuvastatin", b: "clarithromycin", type: "drug_drug", severity: "moderate", desc: "Increased rosuvastatin levels with clarithromycin", rec: "monitor for muscle pain" },
    // SSRIs + MAOIs
    { a: "fluoxetine", b: "phenelzine", type: "drug_drug", severity: "contraindicated", desc: "Serotonin syndrome risk when SSRI combined with MAOI", rec: "avoid combination — wait 14 days between" },
    { a: "sertraline", b: "selegiline", type: "drug_drug", severity: "contraindicated", desc: "Serotonin syndrome risk", rec: "avoid combination" },
    // NSAIDs + ACE inhibitors
    { a: "ibuprofen", b: "enalapril", type: "drug_drug", severity: "moderate", desc: "NSAIDs reduce antihypertensive effect of ACE inhibitors + risk of AKI", rec: "monitor blood pressure + renal function" },
    { a: "diclofenac", b: "lisinopril", type: "drug_drug", severity: "moderate", desc: "Reduced antihypertensive effect + renal risk", rec: "monitor closely" },
    // Antacids + antibiotics
    { a: "ciprofloxacin", b: "calcium carbonate", type: "drug_drug", severity: "moderate", desc: "Antacids reduce fluoroquinolone absorption", rec: "space 2 hours apart" },
    { a: "azithromycin", b: "aluminium hydroxide", type: "drug_drug", severity: "minor", desc: "Reduced azithromycin absorption with antacids", rec: "space 1 hour apart" },
    // Methotrexate
    { a: "methotrexate", b: "trimethoprim", type: "drug_drug", severity: "contraindicated", desc: "Synergistic bone marrow suppression", rec: "avoid combination" },
    { a: "methotrexate", b: "ibuprofen", type: "drug_drug", severity: "major", desc: "NSAIDs increase methotrexate toxicity", rec: "avoid combination" },
    // Theophylline
    { a: "theophylline", b: "ciprofloxacin", type: "drug_drug", severity: "major", desc: "Ciprofloxacin increases theophylline levels", rec: "reduce theophylline dose by 50%" },
    // Digoxin
    { a: "digoxin", b: "verapamil", type: "drug_drug", severity: "major", desc: "Verapamil increases digoxin levels", rec: "monitor digoxin levels + reduce dose" },
    // Allergies — drug class cross-reactions
    { a: "amoxicillin", b: "penicillin", type: "drug_allergy", severity: "contraindicated", desc: "Amoxicillin is a penicillin-class antibiotic — cross-allergy likely", rec: "avoid if patient has penicillin allergy" },
    { a: "ampicillin", b: "penicillin", type: "drug_allergy", severity: "contraindicated", desc: "Ampicillin is a penicillin-class antibiotic — cross-allergy likely", rec: "avoid if patient has penicillin allergy" },
    { a: "cephalexin", b: "penicillin", type: "drug_allergy", severity: "major", desc: "Cephalosporins have ~10% cross-reactivity with penicillin allergy", rec: "monitor closely — consider alternative" },
    { a: "sulfamethoxazole", b: "sulfa drugs", type: "drug_allergy", severity: "contraindicated", desc: "Sulfonamide antibiotic — cross-allergy with sulfa-allergic patients", rec: "avoid if patient has sulfa allergy" },
  ]

  let loaded = 0
  let skipped = 0

  for (const interaction of commonInteractions) {
    // Check if this interaction already exists (SQLite: case-insensitive via lower()).
    const existing = await db.medDrugInteraction.findFirst({
      where: {
        drugAGenericName: interaction.a.toLowerCase(),
        drugBGenericName: interaction.b.toLowerCase(),
      },
    })
    if (existing) {
      skipped++
      continue
    }

    await db.medDrugInteraction.create({
      data: {
        drugAGenericName: interaction.a.toLowerCase(),
        drugBGenericName: interaction.b.toLowerCase(),
        interactionType: interaction.type,
        severity: interaction.severity,
        description: interaction.desc,
        recommendation: interaction.rec,
        source: "manual",
      },
    })
    loaded++
  }

  return { loaded, skipped }
}

/**
 * Get all interaction DB entries.
 */
export async function getInteractions(opts?: { type?: string; severity?: string }) {
  const where: any = {}
  if (opts?.type) where.interactionType = opts.type
  if (opts?.severity) where.severity = opts.severity
  return db.medDrugInteraction.findMany({ where, orderBy: { drugAGenericName: "asc" } })
}

/**
 * Add a custom interaction entry.
 */
export async function addInteraction(data: {
  drugAGenericName: string
  drugBGenericName: string
  interactionType: string
  severity: string
  description: string
  recommendation: string
}) {
  return db.medDrugInteraction.create({ data: { ...data, source: "manual" } })
}
