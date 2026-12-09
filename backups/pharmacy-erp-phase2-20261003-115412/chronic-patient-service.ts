// chronic-patient-service.ts — chronic patient CRM with refill reminders.
//
// P3 Pharmacy ERP Phase 2: enrolls chronic patients (diabetes, hypertension,
// cardiac, etc.), tracks their refill schedule, sends WhatsApp/SMS reminders
// when a refill is due, and records refills.

import { db } from "../db"

/**
 * Enroll a chronic patient. Creates a MedChronicPatient record + sets
 * the next refill date based on the prescription's refillFrequency.
 */
export async function enrollChronicPatient(
  tenantId: string,
  data: { customerId: string; condition: string; prescriptionId?: string },
) {
  // If a prescription is linked, get the refillFrequency.
  let nextRefillDate: Date | null = null
  if (data.prescriptionId) {
    const prescription = await db.medPrescription.findUnique({
      where: { id: data.prescriptionId },
      select: { refillFrequency: true },
    })
    if (prescription?.refillFrequency) {
      nextRefillDate = new Date(Date.now() + prescription.refillFrequency * 24 * 60 * 60 * 1000)
    }
  }

  return db.medChronicPatient.create({
    data: {
      tenantId,
      customerId: data.customerId,
      condition: data.condition,
      prescriptionId: data.prescriptionId || null,
      nextRefillDate,
    },
  })
}

/**
 * Get all chronic patients with refills due within the next 3 days.
 * A refill is "due" when nextRefillDate <= now + 3 days.
 */
export async function getDueRefills(tenantId: string) {
  const dueDate = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000)
  return db.medChronicPatient.findMany({
    where: {
      tenantId,
      isActive: true,
      nextRefillDate: { lte: dueDate },
    },
    select: {
      id: true,
      customerId: true,
      condition: true,
      nextRefillDate: true,
      lastRefillDate: true,
      totalRefills: true,
      prescriptionId: true,
    },
  })
}

/**
 * Send refill reminders to all due chronic patients.
 * Uses WhatsApp service (if configured) or logs to console (dev mode).
 *
 * @returns { sent: number, failed: number }
 */
export async function sendRefillReminders(tenantId: string): Promise<{ sent: number; failed: number }> {
  const duePatients = await getDueRefills(tenantId)
  let sent = 0
  let failed = 0

  for (const patient of duePatients) {
    try {
      // Get the customer's phone number.
      const contact = await db.contact.findUnique({
        where: { id: patient.customerId },
        select: { phone: true, name: true },
      }).catch(() => null)

      if (!contact?.phone) {
        console.warn(`[chronic-patient] No phone for customer ${patient.customerId}`)
        failed++
        continue
      }

      // Get the drug names from the linked prescription.
      let drugNames = "your medicines"
      if (patient.prescriptionId) {
        const prescription = await db.medPrescription.findUnique({
          where: { id: patient.prescriptionId },
          select: { medications: true },
        })
        if (prescription?.medications) {
          try {
            const meds = JSON.parse(prescription.medications) as any[]
            if (meds.length > 0) {
              drugNames = meds.map((m) => m.drugName || m.name).filter(Boolean).join(", ")
            }
          } catch {}
        }
      }

      const message = `Namaste ${contact.name || ""}! 🙏 Your refill for ${drugNames} is due on ${patient.nextRefillDate?.toLocaleDateString("en-IN")}. Please visit us or reply to order a home delivery. Thank you!`

      // Try to send via WhatsApp service.
      try {
        const { sendMessage } = await import("../whatsapp-service")
        await sendMessage({
          to: contact.phone,
          message,
          tenantId,
        })
        console.log(`[chronic-patient] Reminder sent to ${contact.phone}`)
      } catch {
        // Dev mode — log to console.
        console.log(`[chronic-patient] WhatsApp reminder (dev): ${contact.phone} → "${message}"`)
      }

      sent++
    } catch (err: any) {
      console.error(`[chronic-patient] Failed to send reminder:`, err?.message)
      failed++
    }
  }

  return { sent, failed }
}

/**
 * Record a refill for a chronic patient. Creates a MedRefill row +
 * updates the MedChronicPatient with the new nextRefillDate + lastRefillDate.
 */
export async function recordRefill(
  tenantId: string,
  data: { chronicPatientId: string; prescriptionId?: string; batchId?: string; pharmacistRegNumber?: string },
) {
  const patient = await db.medChronicPatient.findUnique({
    where: { id: data.chronicPatientId },
    select: { id: true, prescriptionId: true, condition: true },
  })
  if (!patient) throw new Error(`Chronic patient ${data.chronicPatientId} not found`)

  // Get refill frequency from the prescription.
  let nextRefillDate: Date | null = null
  const prescriptionId = data.prescriptionId || patient.prescriptionId
  if (prescriptionId) {
    const prescription = await db.medPrescription.findUnique({
      where: { id: prescriptionId },
      select: { refillFrequency: true, patientName: true, patientPhone: true },
    })
    if (prescription?.refillFrequency) {
      nextRefillDate = new Date(Date.now() + prescription.refillFrequency * 24 * 60 * 60 * 1000)
    }

    // Create a MedRefill record.
    await db.medRefill.create({
      data: {
        tenantId,
        patientName: prescription?.patientName || "Unknown",
        patientPhone: prescription?.patientPhone || "",
        drugName: patient.condition, // approximate — Phase 3 can be more specific
        refillDate: new Date(),
        status: "completed",
        prescriptionId,
        batchId: data.batchId || null,
        pharmacistRegNumber: data.pharmacistRegNumber || null,
        reminderSent: true,
        reminderSentAt: new Date(),
      },
    })
  }

  // Update the chronic patient record.
  return db.medChronicPatient.update({
    where: { id: data.chronicPatientId },
    data: {
      lastRefillDate: new Date(),
      nextRefillDate,
      totalRefills: { increment: 1 },
    },
  })
}

/**
 * List all chronic patients for a tenant.
 */
export async function getChronicPatients(tenantId: string) {
  return db.medChronicPatient.findMany({
    where: { tenantId },
    orderBy: { enrolledAt: "desc" },
    select: {
      id: true, customerId: true, condition: true, prescriptionId: true,
      isActive: true, lastRefillDate: true, nextRefillDate: true,
      totalRefills: true, monthlySpend: true, enrolledAt: true,
    },
  })
}
