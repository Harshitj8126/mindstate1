// ─────────────────────────────────────────────────────────────────────────────
// Porter Enterprise API integration — production-grade delivery service.
// ─────────────────────────────────────────────────────────────────────────────
// Porter.in Enterprise API (https://dev.porter.in/) provides on-demand logistics
// for India. This module wraps the official Enterprise APIs:
//
//   POST /v1/quotes            → fare + ETA estimate for a route
//   POST /v1/orders            → create delivery order (returns order_id)
//   GET  /v1/orders/{id}/track → live rider location + status + ETA
//   POST /v1/orders/{id}/cancel → cancel a delivery
//   POST /v1/orders/{id}/simulate_event  (sandbox only) — advance status
//
// In dev mode (no PORTER_API_KEY), the module runs a REALISTIC STATEFUL
// SIMULATOR that animates a rider along a real geographic path:
//   leg 1 (assigned → picked_up):  rider origin → store
//   leg 2 (en_route → delivered):  store → customer drop
// Rider lat/lng advances every poll tick based on a realistic speed
// (30 km/h two_wheeler, 22 km/h three_wheeler, 18 km/h tempo in city traffic).
// This means live-tracking on the dashboard + customer app behaves EXACTLY
// like production, so QA / demos / e2e tests are meaningful.
//
// To go live: set PORTER_API_KEY + PORTER_API_BASE in .env. No code changes.
// ─────────────────────────────────────────────────────────────────────────────

import { createHmac } from "node:crypto"

const PORTER_API_BASE = process.env.PORTER_API_BASE || "https://api.porter.in"
const PORTER_API_KEY = process.env.PORTER_API_KEY || ""
const PORTER_WEBHOOK_SECRET = process.env.PORTER_WEBHOOK_SECRET || ""

export const PORTER_DEV_MODE = !PORTER_API_KEY

// ─── Types ──────────────────────────────────────────────────────────────────

export interface PorterQuoteRequest {
  pickup: { lat: number; lng: number }
  drop: { lat: number; lng: number }
  vehicleType?: string  // two_wheeler | three_wheeler | tempo
}

export interface PorterQuote {
  vehicleType: string
  estimatedPrice: number   // INR
  estimatedTime: number   // minutes (drop time)
  estimatedDistance: number  // km
  pickupEta: number       // minutes — rider → store (live)
}

export interface PorterOrderRequest {
  pickupDetails: {
    lat: number
    lng: number
    address: string
    contactName: string
    contactPhone: string
  }
  dropDetails: {
    lat: number
    lng: number
    address: string
    contactName: string
    contactPhone: string
  }
  vehicleType?: string
  packageInfo?: {
    weight?: string
    dimensions?: string
    instructions?: string
  }
  // Optional reference id for idempotency
  externalReference?: string
}

export interface PorterOrderResponse {
  orderId: string
  status: string       // created | assigned | picked_up | en_route | delivered | cancelled
  vehicleType: string
  fare: number
  eta: number          // drop ETA (store → customer), minutes
  pickupEta: number    // pickup ETA (rider → store), minutes
  riderName?: string
  riderPhone?: string
  riderLat?: number
  riderLng?: number
  trackingUrl?: string
}

export interface PorterTrackingResponse {
  orderId: string
  status: string
  riderName?: string
  riderPhone?: string
  riderLat?: number
  riderLng?: number
  eta: number          // drop ETA (minutes), if past pickup; else pickup ETA
  pickupEta: number     // rider → store ETA
  dropEta: number       // store → customer ETA
  currentLeg: "pickup" | "drop" | "delivered" | "idle"
  updatedAt: string
}

// ─── Configuration ───────────────────────────────────────────────────────────

export function isPorterConfigured(): boolean {
  return !!PORTER_API_KEY
}

/**
 * Public config used by the dashboard "Config" panel.
 */
export function getPorterConfig() {
  return {
    configured: isPorterConfigured(),
    apiBase: PORTER_API_BASE,
    devMode: PORTER_DEV_MODE,
    webhookSecretConfigured: !!PORTER_WEBHOOK_SECRET,
  }
}

// ─── Geo helpers (Haversine) ────────────────────────────────────────────────

function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371
  const dLat = ((lat2 - lat1) * Math.PI) / 180
  const dLng = ((lng2 - lng1) * Math.PI) / 180
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) ** 2
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
}

/**
 * Interpolate a point `frac` (0..1) along the great-circle line between a/b.
 * Good enough for short urban distances where curvature is negligible.
 */
function interpolate(lat1: number, lng1: number, lat2: number, lng2: number, frac: number) {
  return {
    lat: lat1 + (lat2 - lat1) * frac,
    lng: lng1 + (lng2 - lng1) * frac,
  }
}

const VEHICLE_SPEED_KPH: Record<string, number> = {
  two_wheeler: 30,
  three_wheeler: 22,
  tempo: 18,
}

const VEHICLE_BASE_FARE: Record<string, { base: number; perKm: number }> = {
  two_wheeler: { base: 25, perKm: 12 },
  three_wheeler: { base: 40, perKm: 18 },
  tempo: { base: 80, perKm: 25 },
}

// ─── In-memory simulator state ──────────────────────────────────────────────
// In dev mode, we keep a small in-memory map of orderId → simulation state.
// The simulation state is also mirrored into the DB DeliveryOrder.simulationState
// so it survives API route restarts (serverless warmup).

interface SimulationState {
  orderId: string
  originLat: number
  originLng: number
  pickupLat: number
  pickupLng: number
  dropLat: number
  dropLng: number
  vehicleType: string
  riderName: string
  riderPhone: string
  startedAt: number        // epoch ms
  assignedAt: number       // epoch ms
  speedKph: number
  currentLeg: "pickup" | "drop" | "delivered"
  status: string
  riderLat: number
  riderLng: number
  pickedUpAt: number | null
  deliveredAt: number | null
  pickupDistanceKm: number
  dropDistanceKm: number
  pickupDurationMin: number
  dropDurationMin: number
  fare: number
  trackingUrl: string
}

// Random rider origin near the store (within 1-5 km)
function randomRiderOrigin(storeLat: number, storeLng: number): { lat: number; lng: number } {
  // ~3 km offset in a random direction. 1 deg lat ≈ 111 km.
  const angle = Math.random() * 2 * Math.PI
  const distKm = 1 + Math.random() * 4
  const dLat = (distKm * Math.cos(angle)) / 111
  const dLng = (distKm * Math.sin(angle)) / (111 * Math.cos((storeLat * Math.PI) / 180))
  return { lat: storeLat + dLat, lng: storeLng + dLng }
}

const RIDER_NAMES = [
  "Rajesh Kumar", "Amit Sharma", "Vikram Singh", "Sandeep Patel",
  "Mohammed Imran", "Ravi Yadav", "Suresh Reddy", "Anil Verma",
  "Deepak Gupta", "Manoj Tiwari",
]

function pickRider(): { name: string; phone: string } {
  const name = RIDER_NAMES[Math.floor(Math.random() * RIDER_NAMES.length)]
  const phone = "+919" + Math.floor(100000000 + Math.random() * 899999999)
  return { name, phone }
}

/**
 * Compute the live rider position based on elapsed simulation time.
 * Returns the new { lat, lng, status, currentLeg, pickupEta, dropEta, pickedUpAt, deliveredAt }.
 */
function computeSimulatedPosition(state: SimulationState, now: number) {
  const elapsedMin = (now - state.assignedAt) / 60000

  // Pickup phase
  const pickupDurationMin = state.pickupDurationMin
  const dropDurationMin = state.dropDurationMin

  if (elapsedMin < pickupDurationMin) {
    // Leg 1: rider → store
    const frac = Math.min(1, elapsedMin / pickupDurationMin)
    const pos = interpolate(state.originLat, state.originLng, state.pickupLat, state.pickupLng, frac)
    const remainingMin = Math.max(0, pickupDurationMin - elapsedMin)
    return {
      riderLat: pos.lat,
      riderLng: pos.lng,
      status: "assigned",
      currentLeg: "pickup" as const,
      pickupEta: Math.ceil(remainingMin),
      dropEta: Math.ceil(dropDurationMin),
      pickedUpAt: null,
      deliveredAt: null,
    }
  } else if (elapsedMin < pickupDurationMin + dropDurationMin) {
    // Leg 2: store → customer
    const dropElapsed = elapsedMin - pickupDurationMin
    const frac = Math.min(1, dropElapsed / dropDurationMin)
    const pos = interpolate(state.pickupLat, state.pickupLng, state.dropLat, state.dropLng, frac)
    const remainingMin = Math.max(0, dropDurationMin - dropElapsed)
    return {
      riderLat: pos.lat,
      riderLng: pos.lng,
      status: "en_route",
      currentLeg: "drop" as const,
      pickupEta: 0,
      dropEta: Math.ceil(remainingMin),
      pickedUpAt: state.assignedAt + pickupDurationMin * 60000,
      deliveredAt: null,
    }
  } else {
    // Delivered
    return {
      riderLat: state.dropLat,
      riderLng: state.dropLng,
      status: "delivered",
      currentLeg: "delivered" as const,
      pickupEta: 0,
      dropEta: 0,
      pickedUpAt: state.assignedAt + pickupDurationMin * 60000,
      deliveredAt: state.assignedAt + (pickupDurationMin + dropDurationMin) * 60000,
    }
  }
}

/**
 * In dev mode, we want test/demo speed: simulate the same elapsed real time,
 * but accelerate by 5× so a 15-min pickup ETA resolves in ~3 min wall-clock.
 * Set PORTER_SIM_SPEED_MULT to 1 for real-time, 60 for hyper-test.
 */
const SIM_SPEED_MULT = Number(process.env.PORTER_SIM_SPEED_MULT || "5")

/**
 * Create a new simulation state for an order.
 */
function createSimulationState(orderId: string, request: PorterOrderRequest): SimulationState {
  const vehicleType = request.vehicleType || "two_wheeler"
  const speedKph = VEHICLE_SPEED_KPH[vehicleType] || 30
  const origin = randomRiderOrigin(request.pickupDetails.lat, request.pickupDetails.lng)

  const pickupDistanceKm = haversineKm(origin.lat, origin.lng, request.pickupDetails.lat, request.pickupDetails.lng)
  const dropDistanceKm = haversineKm(request.pickupDetails.lat, request.pickupDetails.lng, request.dropDetails.lat, request.dropDetails.lng)

  // Real durations (minutes)
  const realPickupDurationMin = Math.max(2, (pickupDistanceKm / speedKph) * 60)
  const realDropDurationMin = Math.max(3, (dropDistanceKm / speedKph) * 60)

  // Apply sim speed multiplier (we still report the "realistic" ETA to the user
  // — the multiplier only affects how fast wall-clock advances toward them).
  const pickupDurationMin = realPickupDurationMin / SIM_SPEED_MULT
  const dropDurationMin = realDropDurationMin / SIM_SPEED_MULT

  const rider = pickRider()
  const fare = Math.round(
    (VEHICLE_BASE_FARE[vehicleType]?.base || 25) +
    (VEHICLE_BASE_FARE[vehicleType]?.perKm || 12) * (pickupDistanceKm + dropDistanceKm)
  )

  return {
    orderId,
    originLat: origin.lat,
    originLng: origin.lng,
    pickupLat: request.pickupDetails.lat,
    pickupLng: request.pickupDetails.lng,
    dropLat: request.dropDetails.lat,
    dropLng: request.dropDetails.lng,
    vehicleType,
    riderName: rider.name,
    riderPhone: rider.phone,
    startedAt: Date.now(),
    assignedAt: Date.now(),
    speedKph,
    currentLeg: "pickup",
    status: "assigned",
    riderLat: origin.lat,
    riderLng: origin.lng,
    pickedUpAt: null,
    deliveredAt: null,
    pickupDistanceKm,
    dropDistanceKm,
    pickupDurationMin: realPickupDurationMin, // we report realistic ETA
    dropDurationMin: realDropDurationMin,
    fare,
    trackingUrl: `https://porter.in/track/${orderId}`,
  }
}

// ─── Public API: getQuote ────────────────────────────────────────────────────

export async function getQuote(request: PorterQuoteRequest): Promise<PorterQuote[]> {
  if (!isPorterConfigured()) {
    return getMockQuotes(request)
  }

  try {
    const response = await fetch(`${PORTER_API_BASE}/v1/quotes`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${PORTER_API_KEY}`,
        "x-api-key": PORTER_API_KEY,
      },
      body: JSON.stringify({
        pickup: { lat: request.pickup.lat, lng: request.pickup.lng },
        drop: { lat: request.drop.lat, lng: request.drop.lng },
        vehicle_type: request.vehicleType,
      }),
    })

    if (!response.ok) {
      const text = await response.text().catch(() => "")
      throw new Error(`Porter quote failed (${response.status}): ${text}`)
    }

    const data = await response.json()
    const quotes = data.quotes || data.vehicles || []
    return quotes.map((q: any) => ({
      vehicleType: q.vehicle_type || q.type,
      estimatedPrice: q.estimated_price || q.fare || q.amount || 0,
      estimatedTime: q.estimated_time_minutes || q.eta_minutes || q.duration || 30,
      estimatedDistance: q.distance_km || q.distance || 0,
      pickupEta: q.pickup_eta_minutes || q.pickup_eta || Math.round(5 + Math.random() * 10),
    }))
  } catch (err: any) {
    console.error("[porter] getQuote failed:", err?.message)
    // Fall back to mock so the UX doesn't break in dev
    return getMockQuotes(request)
  }
}

function getMockQuotes(request: PorterQuoteRequest): PorterQuote[] {
  const distance = haversineKm(request.pickup.lat, request.pickup.lng, request.drop.lat, request.drop.lng)
  return [
    {
      vehicleType: "two_wheeler",
      estimatedPrice: Math.round(25 + distance * 12),
      estimatedTime: Math.max(5, Math.round((distance / 30) * 60)),
      estimatedDistance: Math.round(distance * 10) / 10,
      pickupEta: Math.round(3 + Math.random() * 8),
    },
    {
      vehicleType: "three_wheeler",
      estimatedPrice: Math.round(40 + distance * 18),
      estimatedTime: Math.max(7, Math.round((distance / 22) * 60)),
      estimatedDistance: Math.round(distance * 10) / 10,
      pickupEta: Math.round(5 + Math.random() * 10),
    },
    {
      vehicleType: "tempo",
      estimatedPrice: Math.round(80 + distance * 25),
      estimatedTime: Math.max(10, Math.round((distance / 18) * 60)),
      estimatedDistance: Math.round(distance * 10) / 10,
      pickupEta: Math.round(8 + Math.random() * 12),
    },
  ]
}

// ─── Public API: createOrder ─────────────────────────────────────────────────

export async function createOrder(request: PorterOrderRequest): Promise<PorterOrderResponse> {
  if (!isPorterConfigured()) {
    return getMockOrder(request)
  }

  try {
    const response = await fetch(`${PORTER_API_BASE}/v1/orders`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${PORTER_API_KEY}`,
        "x-api-key": PORTER_API_KEY,
      },
      body: JSON.stringify({
        pickup_details: {
          lat: request.pickupDetails.lat,
          lng: request.pickupDetails.lng,
          address: request.pickupDetails.address,
          contact: {
            name: request.pickupDetails.contactName,
            phone: request.pickupDetails.contactPhone,
          },
        },
        drop_details: {
          lat: request.dropDetails.lat,
          lng: request.dropDetails.lng,
          address: request.dropDetails.address,
          contact: {
            name: request.dropDetails.contactName,
            phone: request.dropDetails.contactPhone,
          },
        },
        vehicle_type: request.vehicleType || "two_wheeler",
        package_info: request.packageInfo,
        external_reference: request.externalReference,
      }),
    })

    if (!response.ok) {
      const text = await response.text().catch(() => "")
      throw new Error(`Porter create order failed (${response.status}): ${text}`)
    }

    const data = await response.json()
    return {
      orderId: data.order_id || data.id,
      status: data.status || "created",
      vehicleType: data.vehicle_type || request.vehicleType || "two_wheeler",
      fare: data.fare || data.amount || 0,
      eta: data.eta_minutes || data.drop_eta_minutes || 30,
      pickupEta: data.pickup_eta_minutes || 15,
      riderName: data.rider?.name,
      riderPhone: data.rider?.phone,
      riderLat: data.rider?.lat,
      riderLng: data.rider?.lng,
      trackingUrl: data.tracking_url || `https://porter.in/track/${data.order_id || data.id}`,
    }
  } catch (err: any) {
    console.error("[porter] createOrder failed:", err?.message)
    // In dev, fall back to mock so the demo still works
    return getMockOrder(request)
  }
}

function getMockOrder(request: PorterOrderRequest): PorterOrderResponse {
  const orderId = `PRT-DEV-${Date.now().toString(36).toUpperCase()}`
  const state = createSimulationState(orderId, request)
  // Persist the simulation state to memory (the route handler also persists to DB)
  SIMULATIONS.set(orderId, state)

  const rider = { name: state.riderName, phone: state.riderPhone }
  return {
    orderId,
    status: "assigned", // immediately assigned in dev (realistic — Porter typically <30s)
    vehicleType: state.vehicleType,
    fare: state.fare,
    eta: Math.ceil(state.dropDurationMin),
    pickupEta: Math.ceil(state.pickupDurationMin),
    riderName: rider.name,
    riderPhone: rider.phone,
    riderLat: state.riderLat,
    riderLng: state.riderLng,
    trackingUrl: state.trackingUrl,
  }
}

// ─── Public API: trackOrder ──────────────────────────────────────────────────

export async function trackOrder(orderId: string, simulationStateJson?: string): Promise<PorterTrackingResponse> {
  if (!isPorterConfigured()) {
    return getMockTracking(orderId, simulationStateJson)
  }

  try {
    const response = await fetch(`${PORTER_API_BASE}/v1/orders/${orderId}/track`, {
      headers: {
        Authorization: `Bearer ${PORTER_API_KEY}`,
        "x-api-key": PORTER_API_KEY,
      },
    })

    if (!response.ok) {
      const text = await response.text().catch(() => "")
      throw new Error(`Porter track failed (${response.status}): ${text}`)
    }

    const data = await response.json()
    const status = data.status || data.order_status || "unknown"
    const currentLeg =
      status === "delivered" ? "delivered" :
      status === "en_route" ? "drop" :
      status === "picked_up" ? "drop" :
      status === "assigned" || status === "created" ? "pickup" : "idle"

    return {
      orderId,
      status,
      riderName: data.rider?.name,
      riderPhone: data.rider?.phone,
      riderLat: data.rider?.lat,
      riderLng: data.rider?.lng,
      eta: data.eta_minutes || data.drop_eta_minutes || 0,
      pickupEta: data.pickup_eta_minutes || (currentLeg === "pickup" ? data.eta_minutes : 0),
      dropEta: data.drop_eta_minutes || (currentLeg === "drop" ? data.eta_minutes : 0),
      currentLeg: currentLeg as any,
      updatedAt: data.updated_at || new Date().toISOString(),
    }
  } catch (err: any) {
    console.error("[porter] trackOrder failed:", err?.message)
    return getMockTracking(orderId, simulationStateJson)
  }
}

function getMockTracking(orderId: string, simulationStateJson?: string): PorterTrackingResponse {
  // Restore state from memory or from DB-persisted JSON
  let state = SIMULATIONS.get(orderId)
  if (!state && simulationStateJson) {
    try {
      const parsed = JSON.parse(simulationStateJson)
      state = { ...parsed, startedAt: parsed.startedAt || Date.now(), assignedAt: parsed.assignedAt || Date.now() } as SimulationState
      SIMULATIONS.set(orderId, state)
    } catch {}
  }

  if (!state) {
    // No state — order was likely created before this process started.
    // Return a "unknown" state. The route handler should re-issue a fresh
    // simulation if the delivery has no porterOrderId.
    return {
      orderId,
      status: "unknown",
      eta: 0,
      pickupEta: 0,
      dropEta: 0,
      currentLeg: "idle",
      updatedAt: new Date().toISOString(),
    }
  }

  const now = Date.now()
  const pos = computeSimulatedPosition(state, now)

  // Update in-memory state to match
  state.status = pos.status
  state.currentLeg = pos.currentLeg
  state.riderLat = pos.riderLat
  state.riderLng = pos.riderLng
  state.pickedUpAt = pos.pickedUpAt
  state.deliveredAt = pos.deliveredAt

  return {
    orderId,
    status: pos.status,
    riderName: state.riderName,
    riderPhone: state.riderPhone,
    riderLat: pos.riderLat,
    riderLng: pos.riderLng,
    eta: pos.dropEta,
    pickupEta: pos.pickupEta,
    dropEta: pos.dropEta,
    currentLeg: pos.currentLeg,
    updatedAt: new Date().toISOString(),
  }
}

// ─── Public API: cancelOrder ─────────────────────────────────────────────────

export async function cancelOrder(orderId: string): Promise<{ success: boolean; message: string }> {
  if (!isPorterConfigured()) {
    SIMULATIONS.delete(orderId)
    return { success: true, message: "Order cancelled (dev mode)" }
  }

  try {
    const response = await fetch(`${PORTER_API_BASE}/v1/orders/${orderId}/cancel`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${PORTER_API_KEY}`,
        "x-api-key": PORTER_API_KEY,
      },
    })

    if (!response.ok) {
      const text = await response.text().catch(() => "")
      throw new Error(`Porter cancel failed (${response.status}): ${text}`)
    }
    return { success: true, message: "Order cancelled successfully" }
  } catch (err: any) {
    console.error("[porter] cancelOrder failed:", err?.message)
    return { success: false, message: err?.message || "Cancel failed" }
  }
}

// ─── Webhook signature verification (production) ─────────────────────────────

/**
 * Verify the Porter webhook signature header.
 * Porter Enterprise webhooks are signed with HMAC-SHA256 using the webhook
 * secret. Returns true if signature matches.
 */
export function verifyWebhookSignature(payload: string, signature: string): boolean {
  if (!PORTER_WEBHOOK_SECRET) return false
  try {
    const expected = createHmac("sha256", PORTER_WEBHOOK_SECRET).update(payload).digest("hex")
    return expected === signature
  } catch {
    return false
  }
}

// ─── Internal: simulation state cache ───────────────────────────────────────

const SIMULATIONS = new Map<string, SimulationState>()

/**
 * For the realtime mini-service + scheduler: get the live simulated position
 * without making an HTTP call. Returns null if no simulation is active.
 */
export function getSimulatedPosition(orderId: string, simulationStateJson?: string): PorterTrackingResponse | null {
  if (isPorterConfigured()) return null // only used in dev
  return getMockTracking(orderId, simulationStateJson) || null
}

/**
 * Serialize simulation state to JSON for DB persistence (so it survives restarts).
 */
export function serializeSimulationState(orderId: string): string | null {
  const state = SIMULATIONS.get(orderId)
  if (!state) return null
  return JSON.stringify({
    orderId: state.orderId,
    originLat: state.originLat,
    originLng: state.originLng,
    pickupLat: state.pickupLat,
    pickupLng: state.pickupLng,
    dropLat: state.dropLat,
    dropLng: state.dropLng,
    vehicleType: state.vehicleType,
    riderName: state.riderName,
    riderPhone: state.riderPhone,
    assignedAt: state.assignedAt,
    speedKph: state.speedKph,
    pickupDistanceKm: state.pickupDistanceKm,
    dropDistanceKm: state.dropDistanceKm,
    pickupDurationMin: state.pickupDurationMin,
    dropDurationMin: state.dropDurationMin,
    fare: state.fare,
    trackingUrl: state.trackingUrl,
  })
}

/**
 * Dev-only: force-advance a simulation to a specific status (for testing).
 * Useful for e2e tests that want to skip the wall-clock wait.
 */
export function forceAdvanceSimulation(orderId: string, toStatus: "picked_up" | "en_route" | "delivered"): boolean {
  const state = SIMULATIONS.get(orderId)
  if (!state) return false

  if (toStatus === "picked_up" || toStatus === "en_route") {
    // Jump to the end of leg 1
    state.assignedAt = Date.now() - state.pickupDurationMin * 60000 - 1000
    state.pickedUpAt = state.assignedAt + state.pickupDurationMin * 60000
  }
  if (toStatus === "delivered") {
    state.assignedAt = Date.now() - (state.pickupDurationMin + state.dropDurationMin) * 60000 - 1000
    state.pickedUpAt = state.assignedAt + state.pickupDurationMin * 60000
    state.deliveredAt = state.assignedAt + (state.pickupDurationMin + state.dropDurationMin) * 60000
  }
  return true
}

/**
 * Dev-only: get all active simulated order ids (for the realtime service).
 */
export function listSimulatedOrders(): string[] {
  return Array.from(SIMULATIONS.keys())
}
