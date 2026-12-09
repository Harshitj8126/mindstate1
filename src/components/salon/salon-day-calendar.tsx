"use client"

// ─────────────────────────────────────────────────────────────────────────────
// SalonDayCalendar — open-salon-style day view with staff columns.
// ─────────────────────────────────────────────────────────────────────────────
// Renders a day grid (9 AM – 9 PM, 30-min slot height) with one column per
// active stylist. Appointments and blocked slots are positioned absolutely
// using their lane assignment + laneCount (so overlapping appointments appear
// side-by-side, not stacked).
//
// Click an empty slot → opens the new-appointment dialog pre-filled with that
// stylist + start time.
// ─────────────────────────────────────────────────────────────────────────────

import { useMemo } from "react"
import { cn } from "@/lib/utils"

export interface DayStylist {
  id: string
  name: string
  color: string
  isActive: boolean
  isWorking: boolean
  workHours?: { startTime: string; endTime: string; breakStart?: string | null; breakEnd?: string | null }
}

export interface DayAppointmentView {
  id: string
  identifier: string | null
  status: string
  scheduledAt: string
  endsAt: string | null
  duration: number
  customerName: string
  customerPhone: string
  customerId: string | null
  serviceId: string
  serviceName: string
  serviceCategory: string
  stylistId: string | null
  stylistName: string | null
  stylistColor: string | null
  price: number
  paymentStatus: string
  notes: string | null
  source: string
  lane: number
  laneCount: number
}

export interface DayBlockedSlotView {
  id: string
  stylistId: string | null
  stylistName: string | null
  startAt: string
  endAt: string
  reason: string | null
  isRecurring: boolean
  lane: number
  laneCount: number
}

interface SalonDayCalendarProps {
  stylists: DayStylist[]
  appointments: DayAppointmentView[]
  blockedSlots: DayBlockedSlotView[]
  date: Date
  onSlotClick?: (stylistId: string, startTime: string) => void
  onAppointmentClick?: (appt: DayAppointmentView) => void
  onBlockClick?: (block: DayBlockedSlotView) => void
}

const OPEN_HOUR = 9
const CLOSE_HOUR = 21
const SLOT_HEIGHT_PX = 32 // 30-min slot = 32px
const HOUR_HEIGHT_PX = SLOT_HEIGHT_PX * 2 // 64px per hour
const SLOTS_PER_HOUR = 2

function timeToMinutes(time: string): number {
  const [h, m] = time.split(":").map(Number)
  return (h || 0) * 60 + (m || 0)
}

function minutesToTime(min: number): string {
  const h = Math.floor(min / 60)
  const m = Math.round(min % 60)
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`
}

const STATUS_COLORS: Record<string, { bg: string; border: string; text: string }> = {
  booked: { bg: "bg-blue-50", border: "border-blue-400", text: "text-blue-900" },
  confirmed: { bg: "bg-purple-50", border: "border-purple-400", text: "text-purple-900" },
  completed: { bg: "bg-emerald-50", border: "border-emerald-400", text: "text-emerald-900" },
  cancelled: { bg: "bg-red-50 opacity-60", border: "border-red-400", text: "text-red-900" },
  "no-show": { bg: "bg-amber-50", border: "border-amber-400", text: "text-amber-900" },
}

const PAYMENT_BADGE: Record<string, string> = {
  pending: "bg-amber-100 text-amber-700",
  paid: "bg-emerald-100 text-emerald-700",
  partial: "bg-orange-100 text-orange-700",
  free: "bg-gray-100 text-gray-600",
}

export function SalonDayCalendar({
  stylists, appointments, blockedSlots, date,
  onSlotClick, onAppointmentClick, onBlockClick,
}: SalonDayCalendarProps) {
  const dayStartMin = OPEN_HOUR * 60
  const dayEndMin = CLOSE_HOUR * 60
  const totalMin = dayEndMin - dayStartMin
  const totalSlots = (totalMin / 30)
  const totalHeightPx = totalSlots * SLOT_HEIGHT_PX

  // Hour markers
  const hours = useMemo(() => {
    const arr: number[] = []
    for (let h = OPEN_HOUR; h <= CLOSE_HOUR; h++) arr.push(h)
    return arr
  }, [])

  // Slot rows for click targets
  const slotRows = useMemo(() => {
    const rows: { hour: number; minute: number }[] = []
    for (let h = OPEN_HOUR; h < CLOSE_HOUR; h++) {
      rows.push({ hour: h, minute: 0 })
      rows.push({ hour: h, minute: 30 })
    }
    return rows
  }, [])

  const workingStylists = stylists.filter(s => s.isWorking)
  const columnCount = workingStylists.length

  return (
    <div className="border rounded-xl overflow-hidden bg-white">
      {/* Header: stylist columns */}
      <div className="flex border-b sticky top-0 bg-white z-10">
        <div className="w-16 shrink-0 border-r p-2 text-xs font-medium text-muted-foreground">
          Time
        </div>
        {workingStylists.map((s) => (
          <div key={s.id} className="flex-1 min-w-[140px] border-r last:border-r-0 p-2 text-center">
            <div className="flex items-center justify-center gap-1.5">
              <div
                className="w-3 h-3 rounded-full"
                style={{ backgroundColor: s.color }}
              />
              <div className="text-sm font-semibold truncate">{s.name}</div>
            </div>
            {s.workHours && (
              <div className="text-[10px] text-muted-foreground mt-0.5">
                {s.workHours.startTime}–{s.workHours.endTime}
                {s.workHours.breakStart && ` · 🍴${s.workHours.breakStart}`}
              </div>
            )}
          </div>
        ))}
        {columnCount === 0 && (
          <div className="flex-1 p-4 text-center text-sm text-muted-foreground">
            No stylists working today. Adjust work schedules in the Schedule tab.
          </div>
        )}
      </div>

      {/* Body: scrollable grid */}
      <div className="relative overflow-y-auto" style={{ maxHeight: "70vh" }}>
        <div className="relative flex" style={{ minHeight: `${totalHeightPx}px` }}>
          {/* Time column */}
          <div className="w-16 shrink-0 border-r relative">
            {hours.map((h, idx) => (
              <div
                key={h}
                className="absolute right-1 text-[10px] text-muted-foreground font-medium"
                style={{ top: `${idx * HOUR_HEIGHT_PX - 6}px` }}
              >
                {String(h).padStart(2, "0")}:00
              </div>
            ))}
            {/* Horizontal dashed lines per hour */}
            {hours.slice(0, -1).map((h, idx) => (
              <div
                key={`line-${h}`}
                className="absolute left-0 right-0 border-t border-dashed border-muted-foreground/20"
                style={{ top: `${(idx + 1) * HOUR_HEIGHT_PX}px` }}
              />
            ))}
          </div>

          {/* Stylist columns */}
          {workingStylists.map((stylist) => {
            const stylistAppts = appointments.filter(a => a.stylistId === stylist.id)
            const stylistBlocks = blockedSlots.filter(b => b.stylistId === stylist.id || b.stylistId === null)
            const workStart = stylist.workHours ? timeToMinutes(stylist.workHours.startTime) : dayStartMin
            const workEnd = stylist.workHours ? timeToMinutes(stylist.workHours.endTime) : dayEndMin
            const breakStart = stylist.workHours?.breakStart ? timeToMinutes(stylist.workHours.breakStart) : null
            const breakEnd = stylist.workHours?.breakEnd ? timeToMinutes(stylist.workHours.breakEnd) : null

            return (
              <div
                key={stylist.id}
                className="flex-1 min-w-[140px] relative border-r last:border-r-0"
                style={{ height: `${totalHeightPx}px` }}
              >
                {/* Slot click targets */}
                {slotRows.map((slot) => {
                  const slotMin = slot.hour * 60 + slot.minute
                  const topPx = ((slotMin - dayStartMin) / 30) * SLOT_HEIGHT_PX
                  const inBreak = breakStart != null && breakEnd != null && slotMin >= breakStart && slotMin < breakEnd
                  const outsideHours = slotMin < workStart || slotMin >= workEnd
                  if (inBreak || outsideHours) return null
                  return (
                    <button
                      key={`${slot.hour}-${slot.minute}`}
                      onClick={() => onSlotClick?.(stylist.id, minutesToTime(slotMin))}
                      className="absolute left-0 right-0 hover:bg-brand/5 transition-colors cursor-pointer"
                      style={{
                        top: `${topPx}px`,
                        height: `${SLOT_HEIGHT_PX}px`,
                      }}
                      aria-label={`Book ${stylist.name} at ${minutesToTime(slotMin)}`}
                    />
                  )
                })}

                {/* Lunch break overlay */}
                {breakStart != null && breakEnd != null && (
                  <div
                    className="absolute left-0 right-0 bg-amber-50/60 border-y border-amber-200 flex items-center justify-center text-[10px] text-amber-700 font-medium"
                    style={{
                      top: `${((breakStart - dayStartMin) / 30) * SLOT_HEIGHT_PX}px`,
                      height: `${((breakEnd - breakStart) / 30) * SLOT_HEIGHT_PX}px`,
                    }}
                  >
                    🍴 Lunch
                  </div>
                )}

                {/* Blocked slots */}
                {stylistBlocks.map((block) => {
                  const blockStart = new Date(block.startAt)
                  const blockEnd = new Date(block.endAt)
                  const topPx = ((blockStart.getHours() * 60 + blockStart.getMinutes() - dayStartMin) / 30) * SLOT_HEIGHT_PX
                  const heightPx = Math.max(SLOT_HEIGHT_PX, ((blockEnd.getTime() - blockStart.getTime()) / 60000 / 30) * SLOT_HEIGHT_PX)
                  const widthPct = 100 / block.laneCount
                  const leftPct = block.lane * widthPct
                  return (
                    <button
                      key={`block-${block.id}`}
                      onClick={() => onBlockClick?.(block)}
                      className="absolute bg-gray-200/80 border-2 border-gray-400 rounded text-[10px] text-gray-700 px-1 py-0.5 hover:bg-gray-300 transition-colors"
                      style={{
                        top: `${topPx}px`,
                        height: `${heightPx}px`,
                        left: `${leftPct}%`,
                        width: `${widthPct}%`,
                      }}
                    >
                      🚫 {block.reason || "Blocked"}
                    </button>
                  )
                })}

                {/* Appointments */}
                {stylistAppts.map((appt) => {
                  const start = new Date(appt.scheduledAt)
                  const end = appt.endsAt ? new Date(appt.endsAt) : new Date(start.getTime() + appt.duration * 60000)
                  const topPx = ((start.getHours() * 60 + start.getMinutes() - dayStartMin) / 30) * SLOT_HEIGHT_PX
                  const heightPx = Math.max(SLOT_HEIGHT_PX, ((end.getTime() - start.getTime()) / 60000 / 30) * SLOT_HEIGHT_PX)
                  const widthPct = 100 / appt.laneCount
                  const leftPct = appt.lane * widthPct
                  const colors = STATUS_COLORS[appt.status] || STATUS_COLORS.booked
                  return (
                    <button
                      key={appt.id}
                      onClick={() => onAppointmentClick?.(appt)}
                      className={cn(
                        "absolute border-l-4 rounded-r shadow-sm hover:shadow-md transition-shadow text-left p-1 overflow-hidden",
                        colors.bg, colors.border, colors.text,
                      )}
                      style={{
                        top: `${topPx}px`,
                        height: `${heightPx}px`,
                        left: `${leftPct}%`,
                        width: `${widthPct}%`,
                      }}
                    >
                      <div className="text-[10px] font-bold truncate">
                        {String(start.getHours()).padStart(2, "0")}:{String(start.getMinutes()).padStart(2, "0")} {appt.customerName}
                      </div>
                      <div className="text-[9px] truncate opacity-80">{appt.serviceName}</div>
                      {heightPx >= 64 && (
                        <div className="flex items-center gap-1 mt-0.5">
                          <span className={cn("px-1 rounded text-[8px] font-medium", PAYMENT_BADGE[appt.paymentStatus] || PAYMENT_BADGE.pending)}>
                            {appt.paymentStatus}
                          </span>
                          <span className="text-[8px] opacity-70">₹{appt.price}</span>
                        </div>
                      )}
                    </button>
                  )
                })}
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
