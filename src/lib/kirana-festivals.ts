// ─────────────────────────────────────────────────────────────────────────────
// Kirana vertical — Festivals + Weather-Demand matrix (Part 5: bharatshop port)
// ─────────────────────────────────────────────────────────────────────────────
// 14 major Indian festivals with their demand signals (which products sell
// more during the festival) and stock-alert reminders. Used by the daily AI
// briefing to suggest which items to keep stocked ahead of a festival.
//
// Also exports a weather → demand matrix: hot / monsoon / cold weather each
// boost or reduce certain kirana categories. The briefing generator combines
// festival + weather signals to give the store owner a one-line actionable tip.

export interface Festival {
  name: string                  // English name
  nameHi: string                // Hindi name
  date: string                  // "MM-DD" — fixed-date approximation
  demandSignals: string[]       // products that sell more during this festival
  stockAlert: string            // one-line stock reminder
}

// 14 festivals covering the major Hindu + Muslim + Christian holidays that
// materially shift kirana demand in India. Dates are simplified to MM-DD
// (some festivals follow the lunar calendar; this is a planning approximation
// — for production a proper panchang lookup would replace these).
export const FESTIVALS: Festival[] = [
  {
    name: "Makar Sankranti",
    nameHi: "मकर संक्रांति",
    date: "01-14",
    demandSignals: ["Til (sesame)", "Gur (jaggery)", "Khichdi rice", "Reori / chikki", "Kite string"],
    stockAlert: "Stock til-gur sweets and chikki — demand peaks 3 days before.",
  },
  {
    name: "Republic Day",
    nameHi: "गणतंत्र दिवस",
    date: "01-26",
    demandSignals: ["Tricolour flags", "Sweets", "Snack packets", "Cold drinks"],
    stockAlert: "Stock tricolour flags + packaged sweets for society events.",
  },
  {
    name: "Holi",
    nameHi: "होली",
    date: "03-25",
    demandSignals: ["Gulal / colours", "Pichkari", "Bhang", "Namkeen + gujiya ingredients", "White clothes"],
    stockAlert: "Order gulal + pichkari 2 weeks ahead — peak sale is the day before.",
  },
  {
    name: "Eid ul-Fitr",
    nameHi: "ईद",
    date: "04-10",
    demandSignals: ["Sevaiyan (vermicelli)", "Dates", "Dry fruits", "Sweets", "Mutton / chicken"],
    stockAlert: "Stock sevaiyan, dates, dry fruits — demand peaks 5 days before Eid.",
  },
  {
    name: "Raksha Bandhan",
    nameHi: "रक्षा बंधन",
    date: "08-19",
    demandSignals: ["Rakhi", "Sweets", "Chocolate boxes", "Gift items", "Coconut"],
    stockAlert: "Order rakhis + chocolate gift packs 2 weeks ahead.",
  },
  {
    name: "Independence Day",
    nameHi: "स्वतंत्रता दिवस",
    date: "08-15",
    demandSignals: ["Tricolour flags", "Sweets", "Snacks", "Cold drinks"],
    stockAlert: "Stock flags + packaged sweets for school / society events.",
  },
  {
    name: "Janmashtami",
    nameHi: "जन्माष्टमी",
    date: "08-26",
    demandSignals: ["Makhan (butter)", "Milk", "Poha", "Sweets", "Flowers"],
    stockAlert: "Stock makhan + milk products — used for Krishna abhishek.",
  },
  {
    name: "Ganesh Chaturthi",
    nameHi: "गणेश चतुर्थी",
    date: "08-27",
    demandSignals: ["Modak ingredients", "Flowers", "Red kumkum", "Banana leaves", "Sweets"],
    stockAlert: "Stock modak ingredients (coconut, jaggery, rice flour) + flowers.",
  },
  {
    name: "Navratri",
    nameHi: "नवरात्रि",
    date: "10-03",
    demandSignals: ["Sabudana", "Kuttu flour", "Singhara flour", "Peanuts", "Rock salt (sendha namak)", "Fruits"],
    stockAlert: "Order vrat-friendly flours + rock salt — 9-day fast drives demand.",
  },
  {
    name: "Dussehra",
    nameHi: "दशहरा",
    date: "10-12",
    demandSignals: ["Sweets", "Flowers", "Marigold garlands", "Incense", "Fruits"],
    stockAlert: "Stock marigold garlands + sweets for Ravan Dahan events.",
  },
  {
    name: "Diwali",
    nameHi: "दीवाली",
    date: "11-01",
    demandSignals: ["Sweets", "Dry fruits", "Candles / diyas", "Firecrackers", "Rangoli colours", "Gift packs", "Namkeen"],
    stockAlert: "BIGGEST festival — order dry fruits + sweets + diyas 3 weeks ahead.",
  },
  {
    name: "Bhai Dooj",
    nameHi: "भाई दूज",
    date: "11-02",
    demandSignals: ["Sweets", "Gift items", "Tilak materials", "Chocolate boxes"],
    stockAlert: "Stock sweets + small gift items — follows Diwali by 2 days.",
  },
  {
    name: "Christmas",
    nameHi: "क्रिसमस",
    date: "12-25",
    demandSignals: ["Cake ingredients", "Plum cake", "Decorations", "Wine (where legal)", "Chocolates", "Gift wraps"],
    stockAlert: "Stock cake ingredients + plum cakes + decorations 2 weeks ahead.",
  },
  {
    name: "New Year's Eve",
    nameHi: "नया साल",
    date: "12-31",
    demandSignals: ["Snack packets", "Cold drinks", "Chips", "Sweets", "Party supplies"],
    stockAlert: "Stock chips + cold drinks + party snacks — peak sale evening of 31st.",
  },
]

/**
 * Find the festival whose date matches the given date (any year).
 * Returns null if no festival falls on that date.
 */
export function getFestivalForDate(date: Date): Festival | null {
  const mmdd = `${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`
  return FESTIVALS.find((f) => f.date === mmdd) ?? null
}

// ─── Weather → demand matrix ─────────────────────────────────────────────────
export type WeatherKind = "hot" | "monsoon" | "cold" | "moderate"

export interface WeatherDemand {
  boost: string[]                  // categories that sell more in this weather
  reduce: string[]                 // categories that sell less
}

export const WEATHER_DEMAND_MATRIX: Record<WeatherKind, WeatherDemand> = {
  hot: {
    boost: ["Cold drinks", "Ice cream", "Glucose / ORS", "Buttermilk", "Coconut water", "Soft drinks", "Lemon"],
    reduce: ["Hot beverages", "Soup", "Heavy sweets", "Ghee"],
  },
  monsoon: {
    boost: ["Tea", "Pakora ingredients (besan, onions)", "Soup", "Maggi noodles", "Hot snacks", "Umbrella", "Paracetamol"],
    reduce: ["Ice cream", "Cold drinks", "Fresh leafy vegetables (spoil faster)"],
  },
  cold: {
    boost: ["Tea", "Coffee", "Soup", "Haldi (turmeric)", "Ginger", "Dry fruits", "Ghee", "Honey", "Chyawanprash"],
    reduce: ["Cold drinks", "Ice cream", "Curd"],
  },
  moderate: {
    boost: [],
    reduce: [],
  },
}

/**
 * Map a weather code from Open-Meteo (WMO code) + temperature into a WeatherKind.
 * Open-Meteo WMO codes: 0-1 clear, 2-3 overcast, 45-48 fog, 51-67 drizzle/rain,
 * 71-77 snow, 80-82 showers, 95-99 thunderstorm.
 */
export function classifyWeather(weatherCode: number, tempC: number): WeatherKind {
  if (tempC >= 35) return "hot"
  if (tempC <= 12) return "cold"
  if ([51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82, 95, 96, 99].includes(weatherCode)) {
    return "monsoon"
  }
  return "moderate"
}

/**
 * Get the demand boost + reduce arrays for a given weather kind.
 */
export function getWeatherDemand(weather: WeatherKind): WeatherDemand {
  return WEATHER_DEMAND_MATRIX[weather] ?? WEATHER_DEMAND_MATRIX.moderate
}
