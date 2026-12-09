// ─────────────────────────────────────────────────────────────────────────────
// Kirana vertical — Daily AI Briefing (Part 5: bharatshop port)
// ─────────────────────────────────────────────────────────────────────────────
// Generates a 3-sentence morning briefing for the kirana store owner. Pulls
// yesterday's sales (OrderEvent sum), low-stock items, weather from the
// Open-Meteo free API, today's festival (if any), and the owner's preferred
// locale. Calls Z.AI chat.completions.create (NOT vision) and upserts a
// KiranaBriefing row keyed by [tenantId, briefingDate].
//
// Skips gracefully for tenants whose businessType !== "retail" — they don't
// get kirana briefings.

import ZAI from "z-ai-web-dev-sdk"
import { db } from "@/lib/db"
import { FESTIVALS, getFestivalForDate, getWeatherDemand, classifyWeather, type WeatherKind } from "./kirana-festivals"

// ─── Z.AI singleton ──────────────────────────────────────────────────────────
let zaiInstance: Awaited<ReturnType<typeof ZAI.create>> | null = null

async function getZai() {
  if (!zaiInstance) {
    zaiInstance = await ZAI.create()
  }
  return zaiInstance
}

// ─── Locale → human-readable script name (passed to the LLM) ─────────────────
export const LANGUAGE_NAMES: Record<string, string> = {
  en: "English",
  hi: "Hindi (Devanagari)",
  bn: "Bengali",
  te: "Telugu",
  ta: "Tamil",
  mr: "Marathi",
  gu: "Gujarati",
  ur: "Urdu",
  kn: "Kannada",
  or: "Odia",
  pa: "Punjabi (Gurmukhi)",
  ml: "Malayalam",
  as: "Assamese",
  bho: "Bhojpuri",
}

// ─── Open-Meteo weather fetch ────────────────────────────────────────────────
interface WeatherInfo {
  tempC: number
  weatherCode: number
  weatherText: string
  kind: WeatherKind
}

// Open-Meteo WMO code → human readable. Reference: https://open-meteo.com/en/docs
function describeWeatherCode(code: number): string {
  const map: Record<number, string> = {
    0: "Clear sky",
    1: "Mainly clear",
    2: "Partly cloudy",
    3: "Overcast",
    45: "Fog",
    48: "Depositing rime fog",
    51: "Light drizzle",
    53: "Moderate drizzle",
    55: "Dense drizzle",
    56: "Light freezing drizzle",
    57: "Dense freezing drizzle",
    61: "Slight rain",
    63: "Moderate rain",
    65: "Heavy rain",
    66: "Light freezing rain",
    67: "Heavy freezing rain",
    71: "Slight snow",
    73: "Moderate snow",
    75: "Heavy snow",
    77: "Snow grains",
    80: "Slight rain showers",
    81: "Moderate rain showers",
    82: "Violent rain showers",
    85: "Slight snow showers",
    86: "Heavy snow showers",
    95: "Thunderstorm",
    96: "Thunderstorm with slight hail",
    99: "Thunderstorm with heavy hail",
  }
  return map[code] ?? `Weather code ${code}`
}

async function fetchWeather(lat: number, lng: number): Promise<WeatherInfo> {
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&current=temperature_2m,weather_code&timezone=Asia/Kolkata`
  try {
    const res = await fetch(url, { next: { revalidate: 0 } })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const body = await res.json() as any
    const tempC = Number(body?.current?.temperature_2m ?? 0)
    const code = Number(body?.current?.weather_code ?? 0)
    return {
      tempC,
      weatherCode: code,
      weatherText: describeWeatherCode(code),
      kind: classifyWeather(code, tempC),
    }
  } catch (err) {
    console.error("[kirana-briefing] weather fetch failed:", err)
    return { tempC: 0, weatherCode: 0, weatherText: "Unknown", kind: "moderate" }
  }
}

// ─── Main briefing generator ─────────────────────────────────────────────────
export interface BriefingResult {
  briefingId: string
  briefingDate: Date
  text: string
  weatherText?: string
  festival?: string
  lowStockCount: number
  yesterdaySales: number
  yesterdayOrders: number
  language: string
  skipped: boolean
}

/**
 * Generate (and upsert) today's daily briefing for a tenant.
 *
 * Steps:
 *  1. Fetch tenant — guard: if businessType !== "retail", skip gracefully
 *     with a no-op KiranaBriefing row so callers know we considered them.
 *  2. Fetch yesterday's OrderEvents + low-stock InventoryItems + User.preferredLocale.
 *  3. Fetch weather from Open-Meteo (StoreDirectory lat/lng or Mumbai fallback).
 *  4. Get festival for today.
 *  5. Call Z.AI chat.completions.create with a 3-sentence morning-briefing prompt.
 *  6. Upsert KiranaBriefing row (unique on [tenantId, briefingDate]).
 */
export async function generateDailyBriefing(tenantId: string): Promise<BriefingResult> {
  const tenant = await db.tenant.findUnique({
    where: { id: tenantId },
    select: {
      id: true,
      name: true,
      businessType: true,
      city: true,
      storeDirectory: { select: { latitude: true, longitude: true } },
      users: { select: { preferredLocale: true }, take: 1 },
    },
  })

  if (!tenant) {
    throw new Error(`Tenant ${tenantId} not found`)
  }

  // ─── 1. Non-retail guard: skip with a no-op row ──────────────────────────
  if (tenant.businessType !== "retail") {
    const today = startOfTodayIST()
    const existing = await db.kiranaBriefing.upsert({
      where: { tenantId_briefingDate: { tenantId, briefingDate: today } },
      create: {
        tenantId,
        briefingDate: today,
        briefingText: "Briefing skipped — tenant is not a retail/kirana business.",
        language: "en",
        weatherText: null,
        festival: null,
        lowStockCount: 0,
        lowStockItems: null,
        yesterdaySales: 0,
        yesterdayOrders: 0,
      },
      update: {},
    })
    return {
      briefingId: existing.id,
      briefingDate: today,
      text: existing.briefingText,
      lowStockCount: 0,
      yesterdaySales: 0,
      yesterdayOrders: 0,
      language: "en",
      skipped: true,
    }
  }

  // ─── 2. Fetch yesterday's sales + low stock + user locale ─────────────────
  const istToday = startOfTodayIST()
  const istYesterdayStart = new Date(istToday)
  istYesterdayStart.setDate(istYesterdayStart.getDate() - 1)
  const istYesterdayEnd = istToday // exclusive upper bound

  const [yesterdayOrders, lowStockItems, user] = await Promise.all([
    db.orderEvent.findMany({
      where: {
        tenantId,
        createdAt: { gte: istYesterdayStart, lt: istYesterdayEnd },
        status: { not: "cancelled" },
      },
      select: { totalAmount: true },
    }),
    db.inventoryItem.findMany({
      where: {
        tenantId,
        isActive: true,
        quantityInStock: { lte: db.inventoryItem.fields.lowStockThreshold },
      },
      select: { id: true, name: true, quantityInStock: true, lowStockThreshold: true, unitOfMeasure: true },
      take: 10,
    }),
    db.user.findFirst({
      where: { tenantId, role: "owner" },
      select: { preferredLocale: true },
    }),
  ])

  const yesterdaySales = yesterdayOrders.reduce((s, o) => s + (o.totalAmount || 0), 0)
  const yesterdayOrdersCount = yesterdayOrders.length
  const preferredLocale = user?.preferredLocale || "en"
  const languageName = LANGUAGE_NAMES[preferredLocale] || "English"

  // ─── 3. Fetch weather ─────────────────────────────────────────────────────
  const lat = tenant.storeDirectory?.latitude ?? 19.0760
  const lng = tenant.storeDirectory?.longitude ?? 72.8777
  const weather = await fetchWeather(lat, lng)
  const weatherDemand = getWeatherDemand(weather.kind)

  // ─── 4. Get today's festival ──────────────────────────────────────────────
  const festival = getFestivalForDate(istToday)

  // ─── 5. Build system prompt + call Z.AI ───────────────────────────────────
  const inventorySummary =
    lowStockItems.length === 0
      ? "All items well-stocked."
      : `Low stock: ${lowStockItems.map((i) => `${i.name} (${i.quantityInStock} ${i.unitOfMeasure})`).join(", ")}.`

  const weatherSummary = `Weather: ${weather.weatherText}, ${Math.round(weather.tempC)}°C (${weather.kind}).`
  const weatherDemandSummary =
    weatherDemand.boost.length > 0
      ? ` Demand boost expected for: ${weatherDemand.boost.join(", ")}.`
      : ""
  const weatherReduceSummary =
    weatherDemand.reduce.length > 0
      ? ` Reduced demand for: ${weatherDemand.reduce.join(", ")}.`
      : ""

  const festivalSummary = festival
    ? `Today is ${festival.name} (${festival.nameHi}). ${festival.stockAlert}`
    : "No festival today."

  const salesSummary = `Yesterday: ${yesterdayOrdersCount} orders, ₹${yesterdaySales.toFixed(2)} revenue.`

  const systemPrompt = `You are a kirana store business advisor for "${tenant.name}" in ${tenant.city || "India"}.
Write a 3-sentence morning briefing for the store owner. Be concrete and actionable.

Data:
- Inventory: ${inventorySummary}
- ${weatherSummary}${weatherDemandSummary}${weatherReduceSummary}
- Festival: ${festivalSummary}
- ${salesSummary}

Rules:
1. Exactly 3 sentences — no more, no less.
2. Sentence 1: Summarise yesterday's performance briefly.
3. Sentence 2: Call out today's most important action (stock reorder, festival prep, weather-driven demand).
4. Sentence 3: Give one specific product/category recommendation.
5. Use ₹ symbol for rupees. No markdown formatting.
6. IMPORTANT: Respond in ${languageName} script only. Do NOT mix scripts.`

  let briefingText = ""
  try {
    const zai = await getZai()
    const completion = await zai.chat.completions.create({
      messages: [
        { role: "assistant", content: systemPrompt },
        { role: "user", content: "Generate today's morning briefing." },
      ],
      thinking: { type: "disabled" },
    })
    briefingText = (completion.choices[0]?.message?.content || "").trim().replace(/\*\*/g, "")
  } catch (err) {
    console.error("[kirana-briefing] Z.AI call failed:", err)
    briefingText = `Yesterday: ${yesterdayOrdersCount} orders, ₹${yesterdaySales.toFixed(2)} revenue. ${festivalSummary} ${inventorySummary} (Briefing fallback — AI call failed.)`
  }

  // ─── 6. Upsert briefing row ───────────────────────────────────────────────
  const lowStockItemsJson = lowStockItems.length > 0 ? JSON.stringify(lowStockItems) : null
  const briefing = await db.kiranaBriefing.upsert({
    where: { tenantId_briefingDate: { tenantId, briefingDate: istToday } },
    create: {
      tenantId,
      briefingDate: istToday,
      weatherText: `${weather.weatherText} (${Math.round(weather.tempC)}°C, ${weather.kind})`,
      festival: festival?.name ?? null,
      lowStockCount: lowStockItems.length,
      lowStockItems: lowStockItemsJson,
      yesterdaySales,
      yesterdayOrders: yesterdayOrdersCount,
      briefingText,
      language: preferredLocale,
    },
    update: {
      weatherText: `${weather.weatherText} (${Math.round(weather.tempC)}°C, ${weather.kind})`,
      festival: festival?.name ?? null,
      lowStockCount: lowStockItems.length,
      lowStockItems: lowStockItemsJson,
      yesterdaySales,
      yesterdayOrders: yesterdayOrdersCount,
      briefingText,
      language: preferredLocale,
    },
  })

  return {
    briefingId: briefing.id,
    briefingDate: istToday,
    text: briefingText,
    weatherText: briefing.weatherText ?? undefined,
    festival: briefing.festival ?? undefined,
    lowStockCount: lowStockItems.length,
    yesterdaySales,
    yesterdayOrders: yesterdayOrdersCount,
    language: preferredLocale,
    skipped: false,
  }
}

/**
 * Fetch the stored briefing for a specific date (no AI call — DB lookup only).
 * `date` defaults to today (IST).
 */
export async function getBriefingForDate(tenantId: string, date: Date = new Date()): Promise<{
  id: string
  briefingDate: Date
  briefingText: string
  weatherText: string | null
  festival: string | null
  lowStockCount: number
  lowStockItems: string | null
  yesterdaySales: number
  yesterdayOrders: number
  language: string
} | null> {
  const istDate = startOfTodayIST(date)
  return db.kiranaBriefing.findUnique({
    where: { tenantId_briefingDate: { tenantId, briefingDate: istDate } },
  })
}

// ─── Helpers ─────────────────────────────────────────────────────────────────
/** Strip time-of-day; return midnight IST as a UTC Date. */
function startOfTodayIST(date: Date = new Date()): Date {
  // IST = UTC+5:30. Get the IST "today" boundary expressed as a UTC Date so the
  // Prisma query (which stores UTC) lines up correctly.
  const offsetMs = 5.5 * 60 * 60 * 1000
  const istNow = new Date(date.getTime() + offsetMs)
  return new Date(Date.UTC(istNow.getUTCFullYear(), istNow.getUTCMonth(), istNow.getUTCDate()))
}

// Re-export so callers can iterate festival dates without a separate import.
export { FESTIVALS }
