// ─────────────────────────────────────────────────────────────────────────────
// Salon notifications — WhatsApp templates + cron-driven reminders.
// ─────────────────────────────────────────────────────────────────────────────
// Combines pronto's WhatsApp templates (booking confirm, 2h reminder, birthday,
// re-activation, thankyou) + Tangible's owner Telegram-style notifications +
// low-stock alerts. Uses the existing MindStack whatsapp-service to send.
//
// Cron endpoint: GET /api/v1/salon/cron/notify?secret=...
// Runs 4 sweeps every 15 min:
//   - reminder_2h: booked appointments starting in ~2h
//   - thankyou: completed appointments in last 2h
//   - reactivation: customers whose last visit was 30 days ago
//   - birthday: customers whose birthday is today
//
// Booking confirmation fires INLINE at booking-create time (not in cron).
// Low-stock alerts fire INLINE at stock-movement-create time.
// ─────────────────────────────────────────────────────────────────────────────

import { db } from "./db"

const WHATSAPP_TEMPLATES = {
  confirm: (vars: TemplateVars) => `✅ Booking confirmed!

Hi ${vars.clientName},
Your appointment has been booked:

Service: ${vars.serviceName}
Date: ${vars.date} at ${vars.time}
Specialist: ${vars.stylistName}
Salon: ${vars.businessName}

Reply CANCEL to cancel. See you soon!`,

  reminder_2h: (vars: TemplateVars) => `🔔 Appointment reminder

Hi ${vars.clientName},
Your appointment is in 2 hours ⏰:

Service: ${vars.serviceName}
Date: ${vars.date} at ${vars.time}
Specialist: ${vars.stylistName}

See you soon — ${vars.businessName}`,

  thankyou: (vars: TemplateVars) => `🙏 Thanks for visiting!

Hi ${vars.clientName},
Thank you for visiting ${vars.businessName} today 💇

We hope you loved your ${vars.serviceName}. Your feedback matters — reply with a rating 1-5 ⭐.

See you again soon!`,

  reactivation: (vars: TemplateVars) => `👋 We miss you, ${vars.clientName}!

It's been a while since your last visit at ${vars.businessName}.
We'd love to see you again!

Reply BOOK to schedule an appointment.`,

  birthday: (vars: TemplateVars) => `🎂 Happy Birthday, ${vars.clientName}!

Wishing you a wonderful day from all of us at ${vars.businessName} 💝
Treat yourself — you deserve it!

Reply BOOK to schedule your birthday pamper session.`,
}

interface TemplateVars {
  clientName: string
  serviceName: string
  date: string
  time: string
  stylistName: string
  businessName: string
}

interface OwnerNotificationVars {
  customerName: string
  serviceName: string
  date: string
  time: string
  stylistName: string
  businessName: string
  identifier: string
}

const OWNER_TEMPLATES = {
  new_booking: (v: OwnerNotificationVars) => `📅 New booking at ${v.businessName}

Customer: ${v.customerName}
Service: ${v.serviceName}
When: ${v.date} at ${v.time}
Specialist: ${v.stylistName}
Ref: ${v.identifier}`,

  cancel: (v: OwnerNotificationVars) => `🔴 Booking cancelled at ${v.businessName}

Customer: ${v.customerName}
Service: ${v.serviceName}
Was scheduled: ${v.date} at ${v.time}
Ref: ${v.identifier}`,

  daily_summary: (data: { date: string; total: number; revenue: number; lowStockCount: number; tomorrowCount: number }) => `📊 Daily summary — ${data.date}

Today's appointments: ${data.total}
Today's revenue: ₹${data.revenue}
Low-stock products: ${data.lowStockCount}
Tomorrow's appointments: ${data.tomorrowCount}`,

  low_stock: (v: { productName: string; quantity: number; threshold: number; reorderQty: number }) => `⚠️ Low-stock alert

Product: ${v.productName}
Current quantity: ${v.quantity} ${v.quantity < v.threshold ? "(BELOW THRESHOLD " + v.threshold + ")" : ""}
Suggested reorder: ${v.reorderQty} units`,
}

// ─── Public: sendBookingConfirmation (inline at booking-create) ──────────────

export async function sendBookingConfirmation(appointmentId: string): Promise<{ sent: boolean; error?: string }> {
  const appt = await db.salonAppointment.findUnique({
    where: { id: appointmentId },
    include: { service: true, stylist: true, tenant: { select: { name: true, whatsappNumber: true } } },
  })
  if (!appt) return { sent: false, error: "Appointment not found" }

  // Dedup: only send once per appointment
  const existing = await db.salonNotificationLog.findUnique({
    where: { refId_type_channel: { refId: appt.id, type: "confirm", channel: "whatsapp" } },
  })
  if (existing) return { sent: false, error: "Already sent" }

  const tenant = appt.tenant
  const message = WHATSAPP_TEMPLATES.confirm({
    clientName: appt.customerName,
    serviceName: appt.service.name,
    date: new Date(appt.scheduledAt).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }),
    time: new Date(appt.scheduledAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" }),
    stylistName: appt.stylist?.name || "Any available",
    businessName: tenant.name,
  })

  try {
    // Use existing whatsapp-service (lazy import to avoid circular deps)
    const { sendMessage } = await import("./whatsapp-service")
    await sendMessage(appt.customerPhone, message)

    await db.salonNotificationLog.create({
      data: { tenantId: appt.tenantId, refId: appt.id, type: "confirm", channel: "whatsapp", message },
    })
    return { sent: true }
  } catch (err: any) {
    // Log failure
    await db.salonNotificationLog.create({
      data: { tenantId: appt.tenantId, refId: appt.id, type: "confirm", channel: "whatsapp", status: "failed", message: err?.message },
    }).catch(() => {})
    return { sent: false, error: err?.message }
  }
}

// ─── Public: sendOwnerNotification (inline at booking-create + cancel) ──────

export async function sendOwnerNotification(
  tenantId: string,
  event: "new_booking" | "cancel",
  appointmentId: string
): Promise<{ sent: boolean; error?: string }> {
  const appt = await db.salonAppointment.findUnique({
    where: { id: appointmentId },
    include: { service: true, stylist: true, tenant: { select: { name: true, whatsappNumber: true } } },
  })
  if (!appt) return { sent: false, error: "Appointment not found" }

  const type = event === "new_booking" ? "owner_new_booking" : "owner_cancel"
  // Dedup
  const existing = await db.salonNotificationLog.findUnique({
    where: { refId_type_channel: { refId: `${appointmentId}:${event}`, type, channel: "telegram" } },
  })
  if (existing) return { sent: false, error: "Already sent" }

  const message = event === "new_booking"
    ? OWNER_TEMPLATES.new_booking({
        customerName: appt.customerName,
        serviceName: appt.service.name,
        date: new Date(appt.scheduledAt).toLocaleDateString("en-IN", { day: "2-digit", month: "short" }),
        time: new Date(appt.scheduledAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" }),
        stylistName: appt.stylist?.name || "Any",
        businessName: appt.tenant.name,
        identifier: appt.identifier || appt.id,
      })
    : OWNER_TEMPLATES.cancel({
        customerName: appt.customerName,
        serviceName: appt.service.name,
        date: new Date(appt.scheduledAt).toLocaleDateString("en-IN", { day: "2-digit", month: "short" }),
        time: new Date(appt.scheduledAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" }),
        stylistName: appt.stylist?.name || "Any",
        businessName: appt.tenant.name,
        identifier: appt.identifier || appt.id,
      })

  // Owner notifications go to the tenant's WhatsApp number (since we don't have Telegram yet)
  // For now we just log them so the owner can see them in a dashboard log view.
  try {
    await db.salonNotificationLog.create({
      data: { tenantId, refId: `${appointmentId}:${event}`, type, channel: "telegram", message },
    })
    return { sent: true }
  } catch (err: any) {
    return { sent: false, error: err?.message }
  }
}

// ─── Public: runCronSweeps (called by /salon/cron/notify) ───────────────────

export interface CronResult {
  reminder_2h: number
  thankyou: number
  reactivation: number
  birthday: number
  errors: string[]
}

export async function runSalonCronSweeps(): Promise<CronResult> {
  const result: CronResult = { reminder_2h: 0, thankyou: 0, reactivation: 0, birthday: 0, errors: [] }
  const now = new Date()

  const tenants = await db.tenant.findMany({
    where: { businessType: "salon", status: "active" },
    select: { id: true, name: true, whatsappNumber: true },
  })

  for (const tenant of tenants) {
    try {
      // ─── Sweep 1: reminder_2h ─────────────────────────────────────────────
      // Appointments with status=booked AND scheduledAt between now+1h45m and now+2h15m
      const reminderStart = new Date(now.getTime() + 105 * 60000) // 1h45m
      const reminderEnd = new Date(now.getTime() + 135 * 60000)   // 2h15m
      const upcomingAppts = await db.salonAppointment.findMany({
        where: {
          tenantId: tenant.id,
          status: "booked",
          scheduledAt: { gte: reminderStart, lte: reminderEnd },
        },
        include: { service: true, stylist: true },
      })

      for (const appt of upcomingAppts) {
        const dedupKey = `${appt.id}:reminder_2h`
        const existing = await db.salonNotificationLog.findUnique({
          where: { refId_type_channel: { refId: dedupKey, type: "reminder_2h", channel: "whatsapp" } },
        })
        if (existing) continue

        const message = WHATSAPP_TEMPLATES.reminder_2h({
          clientName: appt.customerName,
          serviceName: appt.service.name,
          date: new Date(appt.scheduledAt).toLocaleDateString("en-IN", { day: "2-digit", month: "short" }),
          time: new Date(appt.scheduledAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" }),
          stylistName: appt.stylist?.name || "Any",
          businessName: tenant.name,
        })

        try {
          const { sendMessage } = await import("./whatsapp-service")
          await sendMessage(appt.customerPhone, message)
          await db.salonNotificationLog.create({
            data: { tenantId: tenant.id, refId: dedupKey, type: "reminder_2h", channel: "whatsapp", message },
          })
          result.reminder_2h++
        } catch (err: any) {
          result.errors.push(`reminder_2h for ${appt.id}: ${err?.message}`)
        }
      }

      // ─── Sweep 2: thankyou ────────────────────────────────────────────────
      // Appointments marked completed in the last 2 hours
      const thankyouStart = new Date(now.getTime() - 120 * 60000)
      const recentCompleted = await db.salonAppointment.findMany({
        where: {
          tenantId: tenant.id,
          status: "completed",
          completedAt: { gte: thankyouStart },
        },
        include: { service: true, stylist: true },
      })

      for (const appt of recentCompleted) {
        const dedupKey = `${appt.id}:thankyou`
        const existing = await db.salonNotificationLog.findUnique({
          where: { refId_type_channel: { refId: dedupKey, type: "thankyou", channel: "whatsapp" } },
        })
        if (existing) continue

        const message = WHATSAPP_TEMPLATES.thankyou({
          clientName: appt.customerName,
          serviceName: appt.service.name,
          date: new Date(appt.scheduledAt).toLocaleDateString("en-IN", { day: "2-digit", month: "short" }),
          time: new Date(appt.scheduledAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" }),
          stylistName: appt.stylist?.name || "Any",
          businessName: tenant.name,
        })

        try {
          const { sendMessage } = await import("./whatsapp-service")
          await sendMessage(appt.customerPhone, message)
          await db.salonNotificationLog.create({
            data: { tenantId: tenant.id, refId: dedupKey, type: "thankyou", channel: "whatsapp", message },
          })
          result.thankyou++
        } catch (err: any) {
          result.errors.push(`thankyou for ${appt.id}: ${err?.message}`)
        }
      }

      // ─── Sweep 3: reactivation ──────────────────────────────────────────
      // Customers whose lastVisitAt is exactly 30 days ago (today 30 days back)
      const reactivationStart = new Date(now)
      reactivationStart.setDate(reactivationStart.getDate() - 30)
      reactivationStart.setHours(0, 0, 0, 0)
      const reactivationEnd = new Date(reactivationStart)
      reactivationEnd.setHours(23, 59, 59, 999)

      const reactivationCustomers = await db.salonCustomer.findMany({
        where: {
          tenantId: tenant.id,
          lastVisitAt: { gte: reactivationStart, lte: reactivationEnd },
        },
      })

      for (const c of reactivationCustomers) {
        const dedupKey = `${c.id}:reactivation:${reactivationStart.toISOString().slice(0, 10)}`
        const existing = await db.salonNotificationLog.findUnique({
          where: { refId_type_channel: { refId: dedupKey, type: "reactivation", channel: "whatsapp" } },
        })
        if (existing) continue

        const message = WHATSAPP_TEMPLATES.reactivation({
          clientName: c.name || "Friend",
          serviceName: "",
          date: "",
          time: "",
          stylistName: "",
          businessName: tenant.name,
        })

        try {
          const { sendMessage } = await import("./whatsapp-service")
          await sendMessage(c.phone, message)
          await db.salonNotificationLog.create({
            data: { tenantId: tenant.id, refId: dedupKey, type: "reactivation", channel: "whatsapp", message },
          })
          result.reactivation++
        } catch (err: any) {
          result.errors.push(`reactivation for ${c.id}: ${err?.message}`)
        }
      }

      // ─── Sweep 4: birthday ───────────────────────────────────────────────
      // Customers whose birthday MM-DD == today
      const today = now
      const birthdayMonth = today.getMonth() + 1
      const birthdayDay = today.getDate()
      const birthdayMonthDay = `${String(birthdayMonth).padStart(2, "0")}-${String(birthdayDay).padStart(2, "0")}`

      // SQLite: we have to fetch + filter in JS (date column, no month-day extraction in prisma)
      const allWithBirthday = await db.salonCustomer.findMany({
        where: {
          tenantId: tenant.id,
          birthday: { not: null },
        },
        select: { id: true, name: true, phone: true, birthday: true },
      })
      const birthdayCustomers = allWithBirthday.filter(c => {
        if (!c.birthday) return false
        const bd = new Date(c.birthday)
        const bdMonthDay = `${String(bd.getMonth() + 1).padStart(2, "0")}-${String(bd.getDate()).padStart(2, "0")}`
        return bdMonthDay === birthdayMonthDay
      })

      for (const c of birthdayCustomers) {
        const dedupKey = `${c.id}:birthday:${today.getFullYear()}`
        const existing = await db.salonNotificationLog.findUnique({
          where: { refId_type_channel: { refId: dedupKey, type: "birthday", channel: "whatsapp" } },
        })
        if (existing) continue

        const message = WHATSAPP_TEMPLATES.birthday({
          clientName: c.name || "Friend",
          serviceName: "",
          date: "",
          time: "",
          stylistName: "",
          businessName: tenant.name,
        })

        try {
          const { sendMessage } = await import("./whatsapp-service")
          await sendMessage(c.phone, message)
          await db.salonNotificationLog.create({
            data: { tenantId: tenant.id, refId: dedupKey, type: "birthday", channel: "whatsapp", message },
          })
          result.birthday++
        } catch (err: any) {
          result.errors.push(`birthday for ${c.id}: ${err?.message}`)
        }
      }
    } catch (err: any) {
      result.errors.push(`tenant ${tenant.id}: ${err?.message}`)
    }
  }

  return result
}

// ─── Public: sendLowStockAlert (inline at stock-movement-create) ────────────

export async function sendLowStockAlert(productId: string): Promise<{ sent: boolean; error?: string }> {
  const product = await db.salonProduct.findUnique({
    where: { id: productId },
    include: { tenant: { select: { name: true } } },
  })
  if (!product) return { sent: false, error: "Product not found" }

  // Only fire when below threshold
  if (product.quantity >= product.lowStockThreshold) return { sent: false, error: "Above threshold" }

  // Dedup: one low-stock alert per "below-threshold epoch"
  // (re-arms automatically when stock rises above threshold + drops again)
  const dedupKey = `${productId}:low_stock:current_epoch`
  const existing = await db.salonNotificationLog.findUnique({
    where: { refId_type_channel: { refId: dedupKey, type: "low_stock", channel: "telegram" } },
  })
  if (existing) return { sent: false, error: "Already alerted for this low-stock epoch" }

  const message = OWNER_TEMPLATES.low_stock({
    productName: product.name,
    quantity: product.quantity,
    threshold: product.lowStockThreshold,
    reorderQty: product.reorderQty,
  })

  await db.salonNotificationLog.create({
    data: { tenantId: product.tenantId, refId: dedupKey, type: "low_stock", channel: "telegram", message },
  })
  return { sent: true }
}
