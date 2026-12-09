// ─────────────────────────────────────────────────────────────────────────────
// Restaurant ERP — Cuisine Templates (PRD §19.2 — pre-loaded menu templates).
// Wave 4 of the Restaurant ERP build (REST-GAP-W4).
// ─────────────────────────────────────────────────────────────────────────────
// Implements PRD §19.2: "select from pre-loaded cuisine-specific menu templates"
// OR upload existing menu. Each template is a JSON object with:
//   - cuisine name + slug + description
//   - menuItems[]: name, category, description, price, isVeg, isJain, isVegan,
//                  spiceLevel, allergens[], dietaryTags[], station, prepTime,
//                  recipeIngredients[] (with ingredient NAMES, not inventoryIds)
//   - inventoryItems[]: name, category, unitOfMeasure, unitCost, reorderPoint,
//                       reorderQty (common inventory items for this cuisine)
//
// WHY recipeIngredients reference ingredient NAMES (not inventoryIds):
//   The onboarding service creates the inventory items FIRST, then resolves
//   the names to inventoryIds when calling menu-service.createMenuItem. This
//   keeps the templates DB-independent (no hardcoded cuids). See
//   onboarding-service.completeStep2 for the resolution logic.
//
// Available templates:
//   north_indian | south_indian | continental | qsr_fast_food | cafe | bakery
//
// Prices reflect realistic Indian market rates (₹, 2025):
//   Butter Chicken ₹320 | Masala Dosa ₹120 | Filter Coffee ₹40 | Veg Burger ₹120
//   Cappuccino ₹180 | Veg Puff ₹30 | Butter Naan ₹50 | Paneer Tikka ₹240 etc.
// ─────────────────────────────────────────────────────────────────────────────

// ─── Types ───────────────────────────────────────────────────────────────────

export interface TemplateRecipeIngredient {
  /** Ingredient name — MUST match an inventory item name in this template's inventory list. */
  name: string
  quantity: number
  unit: string
}

export type InventoryCategory =
  | "perishable"
  | "dry"
  | "packaging"
  | "beverage"

export interface TemplateInventoryItem {
  name: string
  category: InventoryCategory
  unitOfMeasure: string // kg|g|L|ml|piece|pack|box
  unitCost: number // INR per unitOfMeasure
  reorderPoint?: number
  reorderQty?: number
}

export interface TemplateMenuItem {
  name: string
  category: string // Starters|Main Course|Breads|Rice|Desserts|Beverages|Soups|Salads|Snacks|Combos
  description: string
  price: number // INR
  isVeg: boolean
  isJain: boolean
  isVegan: boolean
  spiceLevel: string // mild|medium|hot|extra_hot
  allergens: string[]
  dietaryTags: string[]
  station: string // grill|fry|salad|dessert|bar|main
  prepTime: number // minutes
  recipeIngredients: TemplateRecipeIngredient[]
  availableChannels?: string[]
}

export interface CuisineTemplate {
  name: string
  slug: string
  description: string
  inventoryItems: TemplateInventoryItem[]
  menuItems: TemplateMenuItem[]
}

// Default available channels — every item is orderable on every channel unless
// overridden by the template item.
const ALL_CHANNELS = ["dine_in", "takeaway", "delivery", "aggregator"]

// ─────────────────────────────────────────────────────────────────────────────
// 1. NORTH INDIAN — 20 menu items + 15 inventory items
// ─────────────────────────────────────────────────────────────────────────────
const northIndian: CuisineTemplate = {
  name: "North Indian",
  slug: "north_indian",
  description:
    "Rich, creamy North Indian cuisine — butter chicken, paneer, dal makhani, tandoori starters, biryani. Default for most Indian QSR + dine-in restaurants.",
  inventoryItems: [
    { name: "Basmati Rice", category: "dry", unitOfMeasure: "kg", unitCost: 25, reorderPoint: 10, reorderQty: 25 },
    { name: "Wheat Flour", category: "dry", unitOfMeasure: "kg", unitCost: 40, reorderPoint: 10, reorderQty: 25 },
    { name: "Toor Dal", category: "dry", unitOfMeasure: "kg", unitCost: 120, reorderPoint: 5, reorderQty: 10 },
    { name: "Paneer", category: "perishable", unitOfMeasure: "kg", unitCost: 320, reorderPoint: 3, reorderQty: 5 },
    { name: "Chicken", category: "perishable", unitOfMeasure: "kg", unitCost: 220, reorderPoint: 5, reorderQty: 10 },
    { name: "Mutton", category: "perishable", unitOfMeasure: "kg", unitCost: 600, reorderPoint: 3, reorderQty: 5 },
    { name: "Tomato", category: "perishable", unitOfMeasure: "kg", unitCost: 30, reorderPoint: 5, reorderQty: 10 },
    { name: "Onion", category: "perishable", unitOfMeasure: "kg", unitCost: 35, reorderPoint: 5, reorderQty: 10 },
    { name: "Ginger", category: "perishable", unitOfMeasure: "kg", unitCost: 80, reorderPoint: 2, reorderQty: 5 },
    { name: "Garlic", category: "perishable", unitOfMeasure: "kg", unitCost: 120, reorderPoint: 2, reorderQty: 5 },
    { name: "Ghee", category: "dry", unitOfMeasure: "L", unitCost: 550, reorderPoint: 2, reorderQty: 5 },
    { name: "Cooking Oil", category: "dry", unitOfMeasure: "L", unitCost: 140, reorderPoint: 5, reorderQty: 10 },
    { name: "Cumin", category: "dry", unitOfMeasure: "kg", unitCost: 400, reorderPoint: 1, reorderQty: 2 },
    { name: "Coriander Powder", category: "dry", unitOfMeasure: "kg", unitCost: 180, reorderPoint: 1, reorderQty: 2 },
    { name: "Turmeric", category: "dry", unitOfMeasure: "kg", unitCost: 240, reorderPoint: 1, reorderQty: 2 },
  ],
  menuItems: [
    // ── Starters (5) ────────────────────────────────────────────────────────
    {
      name: "Paneer Tikka",
      category: "Starters",
      description: "Char-grilled cottage cheese marinated in yogurt + spices, served with mint chutney.",
      price: 240,
      isVeg: true, isJain: false, isVegan: false,
      spiceLevel: "medium",
      allergens: ["dairy"],
      dietaryTags: ["veg", "contains-dairy"],
      station: "grill",
      prepTime: 15,
      recipeIngredients: [
        { name: "Paneer", quantity: 0.15, unit: "kg" },
        { name: "Cooking Oil", quantity: 0.02, unit: "L" },
        { name: "Ginger", quantity: 0.01, unit: "kg" },
        { name: "Garlic", quantity: 0.01, unit: "kg" },
      ],
    },
    {
      name: "Chicken Tikka",
      category: "Starters",
      description: "Boneless chicken pieces marinated in tandoori spices + grilled in clay oven.",
      price: 280,
      isVeg: false, isJain: false, isVegan: false,
      spiceLevel: "medium",
      allergens: ["dairy"],
      dietaryTags: ["non-veg", "contains-dairy"],
      station: "grill",
      prepTime: 18,
      recipeIngredients: [
        { name: "Chicken", quantity: 0.18, unit: "kg" },
        { name: "Cooking Oil", quantity: 0.02, unit: "L" },
        { name: "Ginger", quantity: 0.01, unit: "kg" },
        { name: "Garlic", quantity: 0.01, unit: "kg" },
      ],
    },
    {
      name: "Veg Samosa",
      category: "Starters",
      description: "Crispy pastry stuffed with spiced potato + peas. Served with tamarind chutney.",
      price: 40,
      isVeg: true, isJain: false, isVegan: true,
      spiceLevel: "mild",
      allergens: ["gluten"],
      dietaryTags: ["veg", "vegan", "contains-gluten"],
      station: "fry",
      prepTime: 10,
      recipeIngredients: [
        { name: "Wheat Flour", quantity: 0.05, unit: "kg" },
        { name: "Cooking Oil", quantity: 0.03, unit: "L" },
        { name: "Cumin", quantity: 0.002, unit: "kg" },
      ],
    },
    {
      name: "Chicken Samosa",
      category: "Starters",
      description: "Crispy pastry stuffed with spiced minced chicken + herbs.",
      price: 60,
      isVeg: false, isJain: false, isVegan: false,
      spiceLevel: "medium",
      allergens: ["gluten"],
      dietaryTags: ["non-veg", "contains-gluten"],
      station: "fry",
      prepTime: 12,
      recipeIngredients: [
        { name: "Wheat Flour", quantity: 0.05, unit: "kg" },
        { name: "Chicken", quantity: 0.06, unit: "kg" },
        { name: "Cooking Oil", quantity: 0.03, unit: "L" },
      ],
    },
    {
      name: "Hara Bhara Kabab",
      category: "Starters",
      description: "Spinach + green pea + potato patties, lightly pan-fried. Healthy + colorful.",
      price: 180,
      isVeg: true, isJain: false, isVegan: true,
      spiceLevel: "mild",
      allergens: [],
      dietaryTags: ["veg", "vegan"],
      station: "grill",
      prepTime: 12,
      recipeIngredients: [
        { name: "Cooking Oil", quantity: 0.02, unit: "L" },
        { name: "Cumin", quantity: 0.003, unit: "kg" },
        { name: "Ginger", quantity: 0.01, unit: "kg" },
      ],
    },
    // ── Mains (8) ──────────────────────────────────────────────────────────
    {
      name: "Butter Chicken",
      category: "Main Course",
      description: "Tandoori chicken simmered in rich tomato + butter gravy. The North Indian classic.",
      price: 320,
      isVeg: false, isJain: false, isVegan: false,
      spiceLevel: "medium",
      allergens: ["dairy"],
      dietaryTags: ["non-veg", "contains-dairy"],
      station: "main",
      prepTime: 20,
      recipeIngredients: [
        { name: "Chicken", quantity: 0.2, unit: "kg" },
        { name: "Tomato", quantity: 0.15, unit: "kg" },
        { name: "Ghee", quantity: 0.02, unit: "L" },
        { name: "Ginger", quantity: 0.01, unit: "kg" },
        { name: "Garlic", quantity: 0.01, unit: "kg" },
      ],
    },
    {
      name: "Paneer Butter Masala",
      category: "Main Course",
      description: "Cottage cheese cubes in creamy tomato + cashew gravy with a touch of butter.",
      price: 280,
      isVeg: true, isJain: false, isVegan: false,
      spiceLevel: "mild",
      allergens: ["dairy"],
      dietaryTags: ["veg", "contains-dairy"],
      station: "main",
      prepTime: 18,
      recipeIngredients: [
        { name: "Paneer", quantity: 0.12, unit: "kg" },
        { name: "Tomato", quantity: 0.15, unit: "kg" },
        { name: "Ghee", quantity: 0.02, unit: "L" },
        { name: "Ginger", quantity: 0.01, unit: "kg" },
      ],
    },
    {
      name: "Dal Makhani",
      category: "Main Course",
      description: "Black urad lentils slow-cooked overnight with butter + cream. Rich + smoky.",
      price: 220,
      isVeg: true, isJain: false, isVegan: false,
      spiceLevel: "mild",
      allergens: ["dairy"],
      dietaryTags: ["veg", "contains-dairy"],
      station: "main",
      prepTime: 15,
      recipeIngredients: [
        { name: "Toor Dal", quantity: 0.08, unit: "kg" },
        { name: "Tomato", quantity: 0.05, unit: "kg" },
        { name: "Ghee", quantity: 0.03, unit: "L" },
        { name: "Cooking Oil", quantity: 0.01, unit: "L" },
      ],
    },
    {
      name: "Rajma",
      category: "Main Course",
      description: "Kidney beans in a thick onion-tomato masala. Punjabi homestyle comfort food.",
      price: 180,
      isVeg: true, isJain: false, isVegan: true,
      spiceLevel: "medium",
      allergens: [],
      dietaryTags: ["veg", "vegan", "high-protein"],
      station: "main",
      prepTime: 15,
      recipeIngredients: [
        { name: "Toor Dal", quantity: 0.1, unit: "kg" },
        { name: "Onion", quantity: 0.05, unit: "kg" },
        { name: "Tomato", quantity: 0.05, unit: "kg" },
        { name: "Cooking Oil", quantity: 0.02, unit: "L" },
      ],
    },
    {
      name: "Chole",
      category: "Main Course",
      description: "Chickpeas in a tangy North-Indian masala. Served best with bhature or rice.",
      price: 160,
      isVeg: true, isJain: false, isVegan: true,
      spiceLevel: "medium",
      allergens: [],
      dietaryTags: ["veg", "vegan", "high-protein"],
      station: "main",
      prepTime: 15,
      recipeIngredients: [
        { name: "Toor Dal", quantity: 0.1, unit: "kg" },
        { name: "Onion", quantity: 0.05, unit: "kg" },
        { name: "Tomato", quantity: 0.05, unit: "kg" },
        { name: "Cooking Oil", quantity: 0.02, unit: "L" },
      ],
    },
    {
      name: "Kadai Paneer",
      category: "Main Course",
      description: "Paneer + bell peppers cooked in a kadai with crushed coriander + spices.",
      price: 300,
      isVeg: true, isJain: false, isVegan: false,
      spiceLevel: "hot",
      allergens: ["dairy"],
      dietaryTags: ["veg", "contains-dairy"],
      station: "main",
      prepTime: 15,
      recipeIngredients: [
        { name: "Paneer", quantity: 0.15, unit: "kg" },
        { name: "Onion", quantity: 0.05, unit: "kg" },
        { name: "Tomato", quantity: 0.08, unit: "kg" },
        { name: "Coriander Powder", quantity: 0.01, unit: "kg" },
      ],
    },
    {
      name: "Chicken Curry",
      category: "Main Course",
      description: "Bone-in chicken simmered in onion-tomato masala with traditional spices.",
      price: 260,
      isVeg: false, isJain: false, isVegan: false,
      spiceLevel: "hot",
      allergens: [],
      dietaryTags: ["non-veg"],
      station: "main",
      prepTime: 20,
      recipeIngredients: [
        { name: "Chicken", quantity: 0.2, unit: "kg" },
        { name: "Onion", quantity: 0.08, unit: "kg" },
        { name: "Tomato", quantity: 0.08, unit: "kg" },
        { name: "Cooking Oil", quantity: 0.03, unit: "L" },
      ],
    },
    {
      name: "Mutton Rogan Josh",
      category: "Main Course",
      description: "Tender mutton in a Kashmiri-style red gravy with yogurt + aromatic spices.",
      price: 420,
      isVeg: false, isJain: false, isVegan: false,
      spiceLevel: "hot",
      allergens: ["dairy"],
      dietaryTags: ["non-veg", "contains-dairy"],
      station: "main",
      prepTime: 25,
      recipeIngredients: [
        { name: "Mutton", quantity: 0.2, unit: "kg" },
        { name: "Onion", quantity: 0.05, unit: "kg" },
        { name: "Tomato", quantity: 0.05, unit: "kg" },
        { name: "Ghee", quantity: 0.02, unit: "L" },
        { name: "Turmeric", quantity: 0.005, unit: "kg" },
      ],
    },
    // ── Breads (4) ──────────────────────────────────────────────────────────
    {
      name: "Butter Naan",
      category: "Breads",
      description: "Soft tandoor-baked leavened bread brushed with butter.",
      price: 50,
      isVeg: true, isJain: false, isVegan: false,
      spiceLevel: "mild",
      allergens: ["gluten", "dairy"],
      dietaryTags: ["veg", "contains-gluten", "contains-dairy"],
      station: "grill",
      prepTime: 8,
      recipeIngredients: [
        { name: "Wheat Flour", quantity: 0.08, unit: "kg" },
        { name: "Ghee", quantity: 0.01, unit: "L" },
      ],
    },
    {
      name: "Garlic Naan",
      category: "Breads",
      description: "Naan topped with chopped garlic + coriander, buttered after baking.",
      price: 70,
      isVeg: true, isJain: false, isVegan: false,
      spiceLevel: "mild",
      allergens: ["gluten", "dairy"],
      dietaryTags: ["veg", "contains-gluten", "contains-dairy"],
      station: "grill",
      prepTime: 8,
      recipeIngredients: [
        { name: "Wheat Flour", quantity: 0.08, unit: "kg" },
        { name: "Garlic", quantity: 0.01, unit: "kg" },
        { name: "Ghee", quantity: 0.01, unit: "L" },
      ],
    },
    {
      name: "Tandoori Roti",
      category: "Breads",
      description: "Whole-wheat unleavened flatbread baked in tandoor. Healthy + simple.",
      price: 40,
      isVeg: true, isJain: true, isVegan: true,
      spiceLevel: "mild",
      allergens: ["gluten"],
      dietaryTags: ["veg", "vegan", "jain", "contains-gluten"],
      station: "grill",
      prepTime: 6,
      recipeIngredients: [
        { name: "Wheat Flour", quantity: 0.08, unit: "kg" },
      ],
    },
    {
      name: "Laccha Paratha",
      category: "Breads",
      description: "Multi-layered flaky whole-wheat paratha. Crisp outside, soft inside.",
      price: 60,
      isVeg: true, isJain: true, isVegan: true,
      spiceLevel: "mild",
      allergens: ["gluten"],
      dietaryTags: ["veg", "vegan", "jain", "contains-gluten"],
      station: "grill",
      prepTime: 8,
      recipeIngredients: [
        { name: "Wheat Flour", quantity: 0.1, unit: "kg" },
        { name: "Cooking Oil", quantity: 0.01, unit: "L" },
      ],
    },
    // ── Rice (2) ────────────────────────────────────────────────────────────
    {
      name: "Veg Biryani",
      category: "Rice",
      description: "Long-grain basmati cooked with mixed vegetables + biryani spices. Dum-style.",
      price: 220,
      isVeg: true, isJain: false, isVegan: true,
      spiceLevel: "medium",
      allergens: [],
      dietaryTags: ["veg", "vegan"],
      station: "main",
      prepTime: 20,
      recipeIngredients: [
        { name: "Basmati Rice", quantity: 0.2, unit: "kg" },
        { name: "Cooking Oil", quantity: 0.02, unit: "L" },
        { name: "Onion", quantity: 0.05, unit: "kg" },
        { name: "Cumin", quantity: 0.003, unit: "kg" },
      ],
    },
    {
      name: "Chicken Biryani",
      category: "Rice",
      description: "Hyderabadi-style dum biryani with marinated chicken + saffron rice.",
      price: 280,
      isVeg: false, isJain: false, isVegan: false,
      spiceLevel: "medium",
      allergens: ["dairy"],
      dietaryTags: ["non-veg", "contains-dairy"],
      station: "main",
      prepTime: 25,
      recipeIngredients: [
        { name: "Basmati Rice", quantity: 0.2, unit: "kg" },
        { name: "Chicken", quantity: 0.15, unit: "kg" },
        { name: "Onion", quantity: 0.05, unit: "kg" },
        { name: "Cooking Oil", quantity: 0.02, unit: "L" },
      ],
    },
    // ── Desserts (1) ────────────────────────────────────────────────────────
    {
      name: "Gulab Jamun",
      category: "Desserts",
      description: "Milk-solid dumplings deep-fried + soaked in warm rose-cardamom syrup. 2 pieces.",
      price: 80,
      isVeg: true, isJain: false, isVegan: false,
      spiceLevel: "mild",
      allergens: ["dairy"],
      dietaryTags: ["veg", "contains-dairy"],
      station: "dessert",
      prepTime: 10,
      recipeIngredients: [
        { name: "Cooking Oil", quantity: 0.05, unit: "L" },
        { name: "Ghee", quantity: 0.01, unit: "L" },
      ],
    },
  ],
}

// ─────────────────────────────────────────────────────────────────────────────
// 2. SOUTH INDIAN — 16 menu items + 14 inventory items
// ─────────────────────────────────────────────────────────────────────────────
const southIndian: CuisineTemplate = {
  name: "South Indian",
  slug: "south_indian",
  description:
    "Light, fluffy dosas + idlis + sambar + filter coffee. Vegetarian-friendly, fast turnaround, ideal for breakfast + snack joints.",
  inventoryItems: [
    { name: "Rice", category: "dry", unitOfMeasure: "kg", unitCost: 50, reorderPoint: 10, reorderQty: 25 },
    { name: "Urad Dal", category: "dry", unitOfMeasure: "kg", unitCost: 130, reorderPoint: 5, reorderQty: 10 },
    { name: "Chana Dal", category: "dry", unitOfMeasure: "kg", unitCost: 100, reorderPoint: 3, reorderQty: 5 },
    { name: "Mustard Seeds", category: "dry", unitOfMeasure: "kg", unitCost: 120, reorderPoint: 1, reorderQty: 2 },
    { name: "Curry Leaves", category: "perishable", unitOfMeasure: "kg", unitCost: 100, reorderPoint: 1, reorderQty: 2 },
    { name: "Coconut", category: "perishable", unitOfMeasure: "piece", unitCost: 40, reorderPoint: 5, reorderQty: 10 },
    { name: "Tamarind", category: "dry", unitOfMeasure: "kg", unitCost: 150, reorderPoint: 2, reorderQty: 5 },
    { name: "Sambar Powder", category: "dry", unitOfMeasure: "kg", unitCost: 300, reorderPoint: 1, reorderQty: 2 },
    { name: "Ghee", category: "dry", unitOfMeasure: "L", unitCost: 550, reorderPoint: 1, reorderQty: 5 },
    { name: "Cooking Oil", category: "dry", unitOfMeasure: "L", unitCost: 140, reorderPoint: 5, reorderQty: 10 },
    { name: "Salt", category: "dry", unitOfMeasure: "kg", unitCost: 25, reorderPoint: 2, reorderQty: 5 },
    { name: "Green Chilli", category: "perishable", unitOfMeasure: "kg", unitCost: 80, reorderPoint: 1, reorderQty: 2 },
    { name: "Turmeric", category: "dry", unitOfMeasure: "kg", unitCost: 240, reorderPoint: 1, reorderQty: 2 },
    { name: "Onion", category: "perishable", unitOfMeasure: "kg", unitCost: 35, reorderPoint: 5, reorderQty: 10 },
  ],
  menuItems: [
    // ── Breakfast Classics ─────────────────────────────────────────────────
    {
      name: "Idli",
      category: "Breakfast",
      description: "Steamed rice-lentil cakes. Served with sambar + coconut chutney. 3 pieces.",
      price: 50,
      isVeg: true, isJain: false, isVegan: true,
      spiceLevel: "mild",
      allergens: [],
      dietaryTags: ["veg", "vegan", "gluten-free"],
      station: "main",
      prepTime: 8,
      recipeIngredients: [
        { name: "Rice", quantity: 0.1, unit: "kg" },
        { name: "Urad Dal", quantity: 0.03, unit: "kg" },
        { name: "Salt", quantity: 0.005, unit: "kg" },
      ],
    },
    {
      name: "Vada",
      category: "Breakfast",
      description: "Crispy deep-fried lentil donut. Served with sambar + chutney.",
      price: 50,
      isVeg: true, isJain: false, isVegan: true,
      spiceLevel: "mild",
      allergens: [],
      dietaryTags: ["veg", "vegan", "gluten-free"],
      station: "fry",
      prepTime: 8,
      recipeIngredients: [
        { name: "Urad Dal", quantity: 0.06, unit: "kg" },
        { name: "Cooking Oil", quantity: 0.04, unit: "L" },
        { name: "Green Chilli", quantity: 0.005, unit: "kg" },
      ],
    },
    {
      name: "Plain Dosa",
      category: "Breakfast",
      description: "Crispy rice-lentil crepe. Served with sambar + potato filling + chutneys.",
      price: 80,
      isVeg: true, isJain: false, isVegan: true,
      spiceLevel: "mild",
      allergens: [],
      dietaryTags: ["veg", "vegan", "gluten-free"],
      station: "main",
      prepTime: 10,
      recipeIngredients: [
        { name: "Rice", quantity: 0.12, unit: "kg" },
        { name: "Urad Dal", quantity: 0.03, unit: "kg" },
        { name: "Cooking Oil", quantity: 0.02, unit: "L" },
      ],
    },
    {
      name: "Masala Dosa",
      category: "Breakfast",
      description: "Crispy dosa stuffed with spiced potato-onion filling. Bangalore-style classic.",
      price: 120,
      isVeg: true, isJain: false, isVegan: true,
      spiceLevel: "mild",
      allergens: [],
      dietaryTags: ["veg", "vegan", "gluten-free"],
      station: "main",
      prepTime: 12,
      recipeIngredients: [
        { name: "Rice", quantity: 0.12, unit: "kg" },
        { name: "Urad Dal", quantity: 0.03, unit: "kg" },
        { name: "Onion", quantity: 0.05, unit: "kg" },
        { name: "Cooking Oil", quantity: 0.02, unit: "L" },
        { name: "Mustard Seeds", quantity: 0.003, unit: "kg" },
      ],
    },
    {
      name: "Rava Dosa",
      category: "Breakfast",
      description: "Lacy crispy semolina dosa with cumin + green chilli. Instant batter.",
      price: 100,
      isVeg: true, isJain: false, isVegan: true,
      spiceLevel: "mild",
      allergens: ["gluten"],
      dietaryTags: ["veg", "vegan"],
      station: "main",
      prepTime: 10,
      recipeIngredients: [
        { name: "Rice", quantity: 0.08, unit: "kg" },
        { name: "Cooking Oil", quantity: 0.02, unit: "L" },
        { name: "Green Chilli", quantity: 0.005, unit: "kg" },
        { name: "Curry Leaves", quantity: 0.005, unit: "kg" },
      ],
    },
    {
      name: "Mysore Dosa",
      category: "Breakfast",
      description: "Dosa smeared with spicy red chutney (Mysore masala). Karnataka specialty.",
      price: 130,
      isVeg: true, isJain: false, isVegan: true,
      spiceLevel: "hot",
      allergens: [],
      dietaryTags: ["veg", "vegan", "gluten-free"],
      station: "main",
      prepTime: 12,
      recipeIngredients: [
        { name: "Rice", quantity: 0.12, unit: "kg" },
        { name: "Urad Dal", quantity: 0.03, unit: "kg" },
        { name: "Cooking Oil", quantity: 0.02, unit: "L" },
        { name: "Onion", quantity: 0.04, unit: "kg" },
      ],
    },
    {
      name: "Uthappam",
      category: "Breakfast",
      description: "Thick rice pancake topped with onion-tomato-chilli. Hearty breakfast.",
      price: 100,
      isVeg: true, isJain: false, isVegan: true,
      spiceLevel: "mild",
      allergens: [],
      dietaryTags: ["veg", "vegan", "gluten-free"],
      station: "main",
      prepTime: 10,
      recipeIngredients: [
        { name: "Rice", quantity: 0.12, unit: "kg" },
        { name: "Urad Dal", quantity: 0.03, unit: "kg" },
        { name: "Onion", quantity: 0.04, unit: "kg" },
        { name: "Cooking Oil", quantity: 0.02, unit: "L" },
      ],
    },
    {
      name: "Upma",
      category: "Breakfast",
      description: "Savory semolina porridge with mustard, curry leaves + nuts. Quick + filling.",
      price: 70,
      isVeg: true, isJain: false, isVegan: true,
      spiceLevel: "mild",
      allergens: ["gluten", "nuts"],
      dietaryTags: ["veg", "vegan"],
      station: "main",
      prepTime: 8,
      recipeIngredients: [
        { name: "Cooking Oil", quantity: 0.02, unit: "L" },
        { name: "Mustard Seeds", quantity: 0.003, unit: "kg" },
        { name: "Curry Leaves", quantity: 0.005, unit: "kg" },
        { name: "Onion", quantity: 0.03, unit: "kg" },
      ],
    },
    {
      name: "Pongal",
      category: "Breakfast",
      description: "Rice + moong dal porridge with black pepper + ghee. Tamil Nadu temple food.",
      price: 80,
      isVeg: true, isJain: false, isVegan: false,
      spiceLevel: "mild",
      allergens: ["dairy"],
      dietaryTags: ["veg", "contains-dairy"],
      station: "main",
      prepTime: 12,
      recipeIngredients: [
        { name: "Rice", quantity: 0.1, unit: "kg" },
        { name: "Ghee", quantity: 0.015, unit: "L" },
        { name: "Curry Leaves", quantity: 0.005, unit: "kg" },
      ],
    },
    // ── Rice Varieties ──────────────────────────────────────────────────────
    {
      name: "Bisi Bele Bath",
      category: "Rice",
      description: "Karnataka-style hot rice + lentils + vegetables cooked with tamarind + spices.",
      price: 140,
      isVeg: true, isJain: false, isVegan: true,
      spiceLevel: "medium",
      allergens: [],
      dietaryTags: ["veg", "vegan"],
      station: "main",
      prepTime: 18,
      recipeIngredients: [
        { name: "Rice", quantity: 0.18, unit: "kg" },
        { name: "Tamarind", quantity: 0.01, unit: "kg" },
        { name: "Sambar Powder", quantity: 0.01, unit: "kg" },
        { name: "Ghee", quantity: 0.01, unit: "L" },
      ],
    },
    {
      name: "Sambar Rice",
      category: "Rice",
      description: "Mixed rice + sambar + vegetables. Comfort meal in a bowl.",
      price: 120,
      isVeg: true, isJain: false, isVegan: true,
      spiceLevel: "medium",
      allergens: [],
      dietaryTags: ["veg", "vegan"],
      station: "main",
      prepTime: 12,
      recipeIngredients: [
        { name: "Rice", quantity: 0.18, unit: "kg" },
        { name: "Sambar Powder", quantity: 0.01, unit: "kg" },
        { name: "Tamarind", quantity: 0.01, unit: "kg" },
        { name: "Turmeric", quantity: 0.003, unit: "kg" },
      ],
    },
    {
      name: "Curd Rice",
      category: "Rice",
      description: "Cooling rice + yogurt tempered with mustard + curry leaves. South Indian staple.",
      price: 100,
      isVeg: true, isJain: false, isVegan: false,
      spiceLevel: "mild",
      allergens: ["dairy"],
      dietaryTags: ["veg", "contains-dairy"],
      station: "main",
      prepTime: 8,
      recipeIngredients: [
        { name: "Rice", quantity: 0.18, unit: "kg" },
        { name: "Mustard Seeds", quantity: 0.003, unit: "kg" },
        { name: "Curry Leaves", quantity: 0.005, unit: "kg" },
      ],
    },
    {
      name: "Lemon Rice",
      category: "Rice",
      description: "Tangy rice tempered with mustard, peanuts + curry leaves. Tiffin classic.",
      price: 110,
      isVeg: true, isJain: false, isVegan: true,
      spiceLevel: "mild",
      allergens: ["nuts"],
      dietaryTags: ["veg", "vegan"],
      station: "main",
      prepTime: 10,
      recipeIngredients: [
        { name: "Rice", quantity: 0.18, unit: "kg" },
        { name: "Cooking Oil", quantity: 0.01, unit: "L" },
        { name: "Mustard Seeds", quantity: 0.003, unit: "kg" },
        { name: "Turmeric", quantity: 0.003, unit: "kg" },
      ],
    },
    {
      name: "Tomato Rice",
      category: "Rice",
      description: "Spiced rice with tomato + onion. Light, tangy + flavorful.",
      price: 110,
      isVeg: true, isJain: false, isVegan: true,
      spiceLevel: "medium",
      allergens: [],
      dietaryTags: ["veg", "vegan"],
      station: "main",
      prepTime: 12,
      recipeIngredients: [
        { name: "Rice", quantity: 0.18, unit: "kg" },
        { name: "Onion", quantity: 0.04, unit: "kg" },
        { name: "Cooking Oil", quantity: 0.02, unit: "L" },
        { name: "Mustard Seeds", quantity: 0.003, unit: "kg" },
      ],
    },
    // ── Beverages ────────────────────────────────────────────────────────────
    {
      name: "Filter Coffee",
      category: "Beverages",
      description: "South Indian-style decoction coffee with frothy milk. Served in steel tumbler.",
      price: 40,
      isVeg: true, isJain: false, isVegan: false,
      spiceLevel: "mild",
      allergens: ["dairy"],
      dietaryTags: ["veg", "contains-dairy"],
      station: "bar",
      prepTime: 5,
      recipeIngredients: [
        { name: "Ghee", quantity: 0.005, unit: "L" },
      ],
    },
    {
      name: "Masala Chai",
      category: "Beverages",
      description: "Black tea brewed with milk, ginger + cardamom. Indian household staple.",
      price: 30,
      isVeg: true, isJain: false, isVegan: false,
      spiceLevel: "mild",
      allergens: ["dairy"],
      dietaryTags: ["veg", "contains-dairy"],
      station: "bar",
      prepTime: 6,
      recipeIngredients: [
        { name: "Ghee", quantity: 0.005, unit: "L" },
      ],
    },
  ],
}

// ─────────────────────────────────────────────────────────────────────────────
// 3. CONTINENTAL — 15 menu items + 13 inventory items
// ─────────────────────────────────────────────────────────────────────────────
const continental: CuisineTemplate = {
  name: "Continental",
  slug: "continental",
  description:
    "European-style menu — salads, pastas, pizzas, grilled mains, soups + desserts. Default for cafes with a full kitchen + western clientele.",
  inventoryItems: [
    { name: "Pasta", category: "dry", unitOfMeasure: "kg", unitCost: 200, reorderPoint: 5, reorderQty: 10 },
    { name: "Cheese", category: "perishable", unitOfMeasure: "kg", unitCost: 450, reorderPoint: 2, reorderQty: 5 },
    { name: "Olive Oil", category: "dry", unitOfMeasure: "L", unitCost: 600, reorderPoint: 2, reorderQty: 5 },
    { name: "Lettuce", category: "perishable", unitOfMeasure: "kg", unitCost: 200, reorderPoint: 2, reorderQty: 5 },
    { name: "Chicken Breast", category: "perishable", unitOfMeasure: "kg", unitCost: 350, reorderPoint: 3, reorderQty: 5 },
    { name: "Fish", category: "perishable", unitOfMeasure: "kg", unitCost: 400, reorderPoint: 3, reorderQty: 5 },
    { name: "Potato", category: "perishable", unitOfMeasure: "kg", unitCost: 30, reorderPoint: 5, reorderQty: 10 },
    { name: "Bread", category: "dry", unitOfMeasure: "piece", unitCost: 40, reorderPoint: 10, reorderQty: 20 },
    { name: "Chocolate", category: "dry", unitOfMeasure: "kg", unitCost: 500, reorderPoint: 2, reorderQty: 5 },
    { name: "Cream", category: "perishable", unitOfMeasure: "L", unitCost: 300, reorderPoint: 2, reorderQty: 5 },
    { name: "Garlic", category: "perishable", unitOfMeasure: "kg", unitCost: 120, reorderPoint: 2, reorderQty: 5 },
    { name: "Tomato", category: "perishable", unitOfMeasure: "kg", unitCost: 30, reorderPoint: 5, reorderQty: 10 },
    { name: "Egg", category: "perishable", unitOfMeasure: "piece", unitCost: 7, reorderPoint: 30, reorderQty: 60 },
  ],
  menuItems: [
    // ── Salads ──────────────────────────────────────────────────────────────
    {
      name: "Caesar Salad",
      category: "Salads",
      description: "Crisp romaine lettuce + parmesan + croutons in Caesar dressing.",
      price: 240,
      isVeg: true, isJain: false, isVegan: false,
      spiceLevel: "mild",
      allergens: ["gluten", "dairy", "egg"],
      dietaryTags: ["veg", "contains-gluten", "contains-dairy"],
      station: "salad",
      prepTime: 8,
      recipeIngredients: [
        { name: "Lettuce", quantity: 0.1, unit: "kg" },
        { name: "Cheese", quantity: 0.03, unit: "kg" },
        { name: "Bread", quantity: 0.5, unit: "piece" },
        { name: "Egg", quantity: 1, unit: "piece" },
      ],
    },
    {
      name: "Garden Fresh Salad",
      category: "Salads",
      description: "Mixed greens + tomato + cucumber + carrots in olive oil-lemon dressing.",
      price: 180,
      isVeg: true, isJain: true, isVegan: true,
      spiceLevel: "mild",
      allergens: [],
      dietaryTags: ["veg", "vegan", "jain"],
      station: "salad",
      prepTime: 8,
      recipeIngredients: [
        { name: "Lettuce", quantity: 0.1, unit: "kg" },
        { name: "Tomato", quantity: 0.05, unit: "kg" },
        { name: "Olive Oil", quantity: 0.01, unit: "L" },
      ],
    },
    // ── Soups ────────────────────────────────────────────────────────────────
    {
      name: "Cream of Tomato Soup",
      category: "Soups",
      description: "Velvety tomato soup with cream + croutons. Classic comfort starter.",
      price: 140,
      isVeg: true, isJain: false, isVegan: false,
      spiceLevel: "mild",
      allergens: ["dairy"],
      dietaryTags: ["veg", "contains-dairy"],
      station: "main",
      prepTime: 10,
      recipeIngredients: [
        { name: "Tomato", quantity: 0.15, unit: "kg" },
        { name: "Cream", quantity: 0.02, unit: "L" },
        { name: "Bread", quantity: 0.3, unit: "piece" },
      ],
    },
    // ── Mains ────────────────────────────────────────────────────────────────
    {
      name: "Veg Lasagna",
      category: "Main Course",
      description: "Layered pasta sheets with mixed veg + tomato sauce + cheese. Baked golden.",
      price: 280,
      isVeg: true, isJain: false, isVegan: false,
      spiceLevel: "mild",
      allergens: ["gluten", "dairy"],
      dietaryTags: ["veg", "contains-gluten", "contains-dairy"],
      station: "main",
      prepTime: 20,
      recipeIngredients: [
        { name: "Pasta", quantity: 0.1, unit: "kg" },
        { name: "Cheese", quantity: 0.05, unit: "kg" },
        { name: "Tomato", quantity: 0.08, unit: "kg" },
      ],
    },
    {
      name: "Grilled Chicken Breast",
      category: "Main Course",
      description: "Marinated chicken breast grilled, served with mashed potatoes + veggies.",
      price: 380,
      isVeg: false, isJain: false, isVegan: false,
      spiceLevel: "mild",
      allergens: [],
      dietaryTags: ["non-veg", "high-protein"],
      station: "grill",
      prepTime: 18,
      recipeIngredients: [
        { name: "Chicken Breast", quantity: 0.2, unit: "kg" },
        { name: "Olive Oil", quantity: 0.02, unit: "L" },
        { name: "Garlic", quantity: 0.01, unit: "kg" },
        { name: "Potato", quantity: 0.1, unit: "kg" },
      ],
    },
    {
      name: "Fish & Chips",
      category: "Main Course",
      description: "Beer-battered fish fillet + thick-cut fries + tartar sauce. British pub classic.",
      price: 360,
      isVeg: false, isJain: false, isVegan: false,
      spiceLevel: "mild",
      allergens: ["gluten", "egg"],
      dietaryTags: ["non-veg", "contains-gluten"],
      station: "fry",
      prepTime: 15,
      recipeIngredients: [
        { name: "Fish", quantity: 0.18, unit: "kg" },
        { name: "Potato", quantity: 0.15, unit: "kg" },
        { name: "Egg", quantity: 1, unit: "piece" },
      ],
    },
    {
      name: "Pasta Arrabbiata",
      category: "Main Course",
      description: "Spicy tomato-garlic-chilli sauce with penne. Italian classic with a kick.",
      price: 240,
      isVeg: true, isJain: false, isVegan: true,
      spiceLevel: "hot",
      allergens: ["gluten"],
      dietaryTags: ["veg", "vegan", "contains-gluten"],
      station: "main",
      prepTime: 15,
      recipeIngredients: [
        { name: "Pasta", quantity: 0.12, unit: "kg" },
        { name: "Tomato", quantity: 0.1, unit: "kg" },
        { name: "Garlic", quantity: 0.01, unit: "kg" },
        { name: "Olive Oil", quantity: 0.02, unit: "L" },
      ],
    },
    {
      name: "Pasta Alfredo",
      category: "Main Course",
      description: "Creamy white sauce with parmesan + fettuccine. Rich + decadent.",
      price: 280,
      isVeg: true, isJain: false, isVegan: false,
      spiceLevel: "mild",
      allergens: ["gluten", "dairy"],
      dietaryTags: ["veg", "contains-gluten", "contains-dairy"],
      station: "main",
      prepTime: 15,
      recipeIngredients: [
        { name: "Pasta", quantity: 0.12, unit: "kg" },
        { name: "Cheese", quantity: 0.04, unit: "kg" },
        { name: "Cream", quantity: 0.05, unit: "L" },
      ],
    },
    {
      name: "Margherita Pizza",
      category: "Main Course",
      description: "Naples-style pizza with tomato + mozzarella + basil. Simple + perfect.",
      price: 260,
      isVeg: true, isJain: false, isVegan: false,
      spiceLevel: "mild",
      allergens: ["gluten", "dairy"],
      dietaryTags: ["veg", "contains-gluten", "contains-dairy"],
      station: "main",
      prepTime: 18,
      recipeIngredients: [
        { name: "Cheese", quantity: 0.08, unit: "kg" },
        { name: "Tomato", quantity: 0.1, unit: "kg" },
        { name: "Olive Oil", quantity: 0.01, unit: "L" },
      ],
    },
    // ── Sides ────────────────────────────────────────────────────────────────
    {
      name: "Garlic Bread",
      category: "Sides",
      description: "Toasted bread with garlic butter + herbs. Perfect side for pasta.",
      price: 120,
      isVeg: true, isJain: false, isVegan: false,
      spiceLevel: "mild",
      allergens: ["gluten", "dairy"],
      dietaryTags: ["veg", "contains-gluten", "contains-dairy"],
      station: "main",
      prepTime: 8,
      recipeIngredients: [
        { name: "Bread", quantity: 1, unit: "piece" },
        { name: "Garlic", quantity: 0.01, unit: "kg" },
        { name: "Olive Oil", quantity: 0.01, unit: "L" },
      ],
    },
    {
      name: "Mashed Potatoes",
      category: "Sides",
      description: "Creamy mashed potatoes with butter + herbs. Smooth + buttery.",
      price: 140,
      isVeg: true, isJain: false, isVegan: false,
      spiceLevel: "mild",
      allergens: ["dairy"],
      dietaryTags: ["veg", "contains-dairy"],
      station: "main",
      prepTime: 10,
      recipeIngredients: [
        { name: "Potato", quantity: 0.2, unit: "kg" },
        { name: "Cream", quantity: 0.03, unit: "L" },
      ],
    },
    {
      name: "French Fries",
      category: "Sides",
      description: "Golden fried potato sticks with sea salt. Classic side + kids' favorite.",
      price: 130,
      isVeg: true, isJain: true, isVegan: true,
      spiceLevel: "mild",
      allergens: [],
      dietaryTags: ["veg", "vegan", "jain"],
      station: "fry",
      prepTime: 8,
      recipeIngredients: [
        { name: "Potato", quantity: 0.18, unit: "kg" },
      ],
    },
    // ── Desserts ─────────────────────────────────────────────────────────────
    {
      name: "Brownie",
      category: "Desserts",
      description: "Warm fudgy chocolate brownie with a scoop of vanilla ice cream.",
      price: 160,
      isVeg: true, isJain: false, isVegan: false,
      spiceLevel: "mild",
      allergens: ["gluten", "dairy", "egg"],
      dietaryTags: ["veg", "contains-gluten", "contains-dairy"],
      station: "dessert",
      prepTime: 10,
      recipeIngredients: [
        { name: "Chocolate", quantity: 0.06, unit: "kg" },
        { name: "Egg", quantity: 2, unit: "piece" },
      ],
    },
    {
      name: "Cheesecake",
      category: "Desserts",
      description: "New York-style baked cheesecake with biscuit base. 1 slice.",
      price: 200,
      isVeg: true, isJain: false, isVegan: false,
      spiceLevel: "mild",
      allergens: ["gluten", "dairy", "egg"],
      dietaryTags: ["veg", "contains-gluten", "contains-dairy"],
      station: "dessert",
      prepTime: 8,
      recipeIngredients: [
        { name: "Cheese", quantity: 0.08, unit: "kg" },
        { name: "Cream", quantity: 0.04, unit: "L" },
        { name: "Egg", quantity: 1, unit: "piece" },
      ],
    },
    // ── Beverages ─────────────────────────────────────────────────────────────
    {
      name: "Cappuccino",
      category: "Beverages",
      description: "Espresso with steamed milk + thick foamed milk. Italian classic.",
      price: 180,
      isVeg: true, isJain: false, isVegan: false,
      spiceLevel: "mild",
      allergens: ["dairy"],
      dietaryTags: ["veg", "contains-dairy"],
      station: "bar",
      prepTime: 5,
      recipeIngredients: [
        { name: "Cheese", quantity: 0.005, unit: "kg" },
      ],
    },
  ],
}

// ─────────────────────────────────────────────────────────────────────────────
// 4. QSR / FAST FOOD — 15 menu items + 12 inventory items
// ─────────────────────────────────────────────────────────────────────────────
const qsrFastFood: CuisineTemplate = {
  name: "QSR / Fast Food",
  slug: "qsr_fast_food",
  description:
    "Burgers, pizzas, wraps, fried chicken, milkshakes. High-volume quick-service format optimized for delivery + takeaway.",
  inventoryItems: [
    { name: "Burger Buns", category: "dry", unitOfMeasure: "piece", unitCost: 8, reorderPoint: 50, reorderQty: 100 },
    { name: "Chicken Patty", category: "perishable", unitOfMeasure: "piece", unitCost: 40, reorderPoint: 30, reorderQty: 60 },
    { name: "Veg Patty", category: "perishable", unitOfMeasure: "piece", unitCost: 25, reorderPoint: 30, reorderQty: 60 },
    { name: "Potato", category: "perishable", unitOfMeasure: "kg", unitCost: 30, reorderPoint: 10, reorderQty: 20 },
    { name: "Cheese Slice", category: "perishable", unitOfMeasure: "piece", unitCost: 10, reorderPoint: 30, reorderQty: 60 },
    { name: "Lettuce", category: "perishable", unitOfMeasure: "kg", unitCost: 200, reorderPoint: 2, reorderQty: 5 },
    { name: "Tomato Ketchup", category: "dry", unitOfMeasure: "kg", unitCost: 120, reorderPoint: 5, reorderQty: 10 },
    { name: "Mayonnaise", category: "dry", unitOfMeasure: "kg", unitCost: 200, reorderPoint: 2, reorderQty: 5 },
    { name: "Milk", category: "perishable", unitOfMeasure: "L", unitCost: 60, reorderPoint: 10, reorderQty: 20 },
    { name: "Ice Cream", category: "perishable", unitOfMeasure: "L", unitCost: 300, reorderPoint: 5, reorderQty: 10 },
    { name: "Chicken Wings", category: "perishable", unitOfMeasure: "kg", unitCost: 300, reorderPoint: 5, reorderQty: 10 },
    { name: "Pizza Dough", category: "dry", unitOfMeasure: "piece", unitCost: 30, reorderPoint: 20, reorderQty: 40 },
  ],
  menuItems: [
    // ── Burgers ──────────────────────────────────────────────────────────────
    {
      name: "Veg Burger",
      category: "Burgers",
      description: "Crispy veg patty + cheese + lettuce + tomato + mayo in a soft bun.",
      price: 120,
      isVeg: true, isJain: false, isVegan: false,
      spiceLevel: "mild",
      allergens: ["gluten", "dairy"],
      dietaryTags: ["veg", "contains-gluten", "contains-dairy"],
      station: "main",
      prepTime: 8,
      recipeIngredients: [
        { name: "Burger Buns", quantity: 1, unit: "piece" },
        { name: "Veg Patty", quantity: 1, unit: "piece" },
        { name: "Cheese Slice", quantity: 1, unit: "piece" },
        { name: "Lettuce", quantity: 0.02, unit: "kg" },
        { name: "Mayonnaise", quantity: 0.02, unit: "kg" },
      ],
    },
    {
      name: "Chicken Burger",
      category: "Burgers",
      description: "Juicy chicken patty + cheese + lettuce + tomato + mayo in a soft bun.",
      price: 150,
      isVeg: false, isJain: false, isVegan: false,
      spiceLevel: "mild",
      allergens: ["gluten", "dairy"],
      dietaryTags: ["non-veg", "contains-gluten", "contains-dairy"],
      station: "main",
      prepTime: 8,
      recipeIngredients: [
        { name: "Burger Buns", quantity: 1, unit: "piece" },
        { name: "Chicken Patty", quantity: 1, unit: "piece" },
        { name: "Cheese Slice", quantity: 1, unit: "piece" },
        { name: "Mayonnaise", quantity: 0.02, unit: "kg" },
      ],
    },
    // ── Sides ─────────────────────────────────────────────────────────────────
    {
      name: "French Fries",
      category: "Sides",
      description: "Crispy golden fries lightly salted. Regular size.",
      price: 90,
      isVeg: true, isJain: true, isVegan: true,
      spiceLevel: "mild",
      allergens: [],
      dietaryTags: ["veg", "vegan", "jain"],
      station: "fry",
      prepTime: 6,
      recipeIngredients: [
        { name: "Potato", quantity: 0.15, unit: "kg" },
      ],
    },
    {
      name: "Fried Chicken",
      category: "Sides",
      description: "Crispy fried chicken pieces with secret-recipe seasoning. 4 pieces.",
      price: 220,
      isVeg: false, isJain: false, isVegan: false,
      spiceLevel: "hot",
      allergens: ["gluten"],
      dietaryTags: ["non-veg", "contains-gluten"],
      station: "fry",
      prepTime: 12,
      recipeIngredients: [
        { name: "Chicken Wings", quantity: 0.18, unit: "kg" },
      ],
    },
    // ── Pizzas ───────────────────────────────────────────────────────────────
    {
      name: "Veg Pizza (Small)",
      category: "Pizzas",
      description: '8" pizza with onion + capsicum + tomato + mozzarella.',
      price: 180,
      isVeg: true, isJain: false, isVegan: false,
      spiceLevel: "mild",
      allergens: ["gluten", "dairy"],
      dietaryTags: ["veg", "contains-gluten", "contains-dairy"],
      station: "main",
      prepTime: 12,
      recipeIngredients: [
        { name: "Pizza Dough", quantity: 1, unit: "piece" },
        { name: "Cheese Slice", quantity: 2, unit: "piece" },
        { name: "Tomato Ketchup", quantity: 0.05, unit: "kg" },
      ],
    },
    {
      name: "Veg Pizza (Medium)",
      category: "Pizzas",
      description: '10" pizza with onion + capsicum + tomato + extra cheese.',
      price: 260,
      isVeg: true, isJain: false, isVegan: false,
      spiceLevel: "mild",
      allergens: ["gluten", "dairy"],
      dietaryTags: ["veg", "contains-gluten", "contains-dairy"],
      station: "main",
      prepTime: 12,
      recipeIngredients: [
        { name: "Pizza Dough", quantity: 1, unit: "piece" },
        { name: "Cheese Slice", quantity: 3, unit: "piece" },
        { name: "Tomato Ketchup", quantity: 0.06, unit: "kg" },
      ],
    },
    {
      name: "Veg Pizza (Large)",
      category: "Pizzas",
      description: '12" pizza with onion + capsicum + tomato + double cheese.',
      price: 340,
      isVeg: true, isJain: false, isVegan: false,
      spiceLevel: "mild",
      allergens: ["gluten", "dairy"],
      dietaryTags: ["veg", "contains-gluten", "contains-dairy"],
      station: "main",
      prepTime: 14,
      recipeIngredients: [
        { name: "Pizza Dough", quantity: 1, unit: "piece" },
        { name: "Cheese Slice", quantity: 4, unit: "piece" },
        { name: "Tomato Ketchup", quantity: 0.08, unit: "kg" },
      ],
    },
    {
      name: "Chicken Pizza",
      category: "Pizzas",
      description: '10" pizza with marinated chicken chunks + onion + mozzarella.',
      price: 320,
      isVeg: false, isJain: false, isVegan: false,
      spiceLevel: "medium",
      allergens: ["gluten", "dairy"],
      dietaryTags: ["non-veg", "contains-gluten", "contains-dairy"],
      station: "main",
      prepTime: 14,
      recipeIngredients: [
        { name: "Pizza Dough", quantity: 1, unit: "piece" },
        { name: "Chicken Patty", quantity: 1, unit: "piece" },
        { name: "Cheese Slice", quantity: 3, unit: "piece" },
        { name: "Tomato Ketchup", quantity: 0.05, unit: "kg" },
      ],
    },
    // ── Wraps ────────────────────────────────────────────────────────────────
    {
      name: "Veg Wrap",
      category: "Wraps",
      description: "Veg patty + salad + mayo wrapped in a soft tortilla. On-the-go meal.",
      price: 110,
      isVeg: true, isJain: false, isVegan: false,
      spiceLevel: "mild",
      allergens: ["gluten", "dairy"],
      dietaryTags: ["veg", "contains-gluten", "contains-dairy"],
      station: "main",
      prepTime: 6,
      recipeIngredients: [
        { name: "Veg Patty", quantity: 1, unit: "piece" },
        { name: "Lettuce", quantity: 0.02, unit: "kg" },
        { name: "Mayonnaise", quantity: 0.02, unit: "kg" },
      ],
    },
    {
      name: "Chicken Wrap",
      category: "Wraps",
      description: "Chicken patty + salad + mayo wrapped in a soft tortilla. Hearty + portable.",
      price: 140,
      isVeg: false, isJain: false, isVegan: false,
      spiceLevel: "mild",
      allergens: ["gluten", "dairy"],
      dietaryTags: ["non-veg", "contains-gluten", "contains-dairy"],
      station: "main",
      prepTime: 6,
      recipeIngredients: [
        { name: "Chicken Patty", quantity: 1, unit: "piece" },
        { name: "Lettuce", quantity: 0.02, unit: "kg" },
        { name: "Mayonnaise", quantity: 0.02, unit: "kg" },
      ],
    },
    // ── Hot Dogs ─────────────────────────────────────────────────────────────
    {
      name: "Hot Dog",
      category: "Hot Dogs",
      description: "Classic sausage in a soft bun with mustard + ketchup.",
      price: 130,
      isVeg: false, isJain: false, isVegan: false,
      spiceLevel: "mild",
      allergens: ["gluten"],
      dietaryTags: ["non-veg", "contains-gluten"],
      station: "main",
      prepTime: 6,
      recipeIngredients: [
        { name: "Burger Buns", quantity: 1, unit: "piece" },
        { name: "Tomato Ketchup", quantity: 0.02, unit: "kg" },
        { name: "Mayonnaise", quantity: 0.02, unit: "kg" },
      ],
    },
    // ── Milkshakes ────────────────────────────────────────────────────────────
    {
      name: "Chocolate Milkshake",
      category: "Beverages",
      description: "Thick chocolate milkshake topped with whipped cream.",
      price: 130,
      isVeg: true, isJain: false, isVegan: false,
      spiceLevel: "mild",
      allergens: ["dairy"],
      dietaryTags: ["veg", "contains-dairy"],
      station: "bar",
      prepTime: 5,
      recipeIngredients: [
        { name: "Milk", quantity: 0.2, unit: "L" },
        { name: "Ice Cream", quantity: 0.05, unit: "L" },
      ],
    },
    {
      name: "Strawberry Milkshake",
      category: "Beverages",
      description: "Creamy strawberry milkshake with real fruit + whipped cream.",
      price: 130,
      isVeg: true, isJain: false, isVegan: false,
      spiceLevel: "mild",
      allergens: ["dairy"],
      dietaryTags: ["veg", "contains-dairy"],
      station: "bar",
      prepTime: 5,
      recipeIngredients: [
        { name: "Milk", quantity: 0.2, unit: "L" },
        { name: "Ice Cream", quantity: 0.05, unit: "L" },
      ],
    },
    {
      name: "Vanilla Milkshake",
      category: "Beverages",
      description: "Classic vanilla milkshake. Thick + creamy.",
      price: 120,
      isVeg: true, isJain: false, isVegan: false,
      spiceLevel: "mild",
      allergens: ["dairy"],
      dietaryTags: ["veg", "contains-dairy"],
      station: "bar",
      prepTime: 5,
      recipeIngredients: [
        { name: "Milk", quantity: 0.2, unit: "L" },
        { name: "Ice Cream", quantity: 0.05, unit: "L" },
      ],
    },
    // ── Soft Drinks ──────────────────────────────────────────────────────────
    {
      name: "Soft Drink",
      category: "Beverages",
      description: "Chilled cola/soda. Choice of Coke, Pepsi, Sprite, Fanta.",
      price: 50,
      isVeg: true, isJain: true, isVegan: true,
      spiceLevel: "mild",
      allergens: [],
      dietaryTags: ["veg", "vegan", "jain"],
      station: "bar",
      prepTime: 2,
      recipeIngredients: [
        { name: "Ice Cream", quantity: 0.01, unit: "L" },
      ],
    },
  ],
}

// ─────────────────────────────────────────────────────────────────────────────
// 5. CAFE — 15 menu items + 10 inventory items
// ─────────────────────────────────────────────────────────────────────────────
const cafe: CuisineTemplate = {
  name: "Cafe",
  slug: "cafe",
  description:
    "Coffee + tea + light bites — sandwiches, pasta, maggi, fries. Cozy cafe format for dine-in + remote workers.",
  inventoryItems: [
    { name: "Coffee Beans", category: "dry", unitOfMeasure: "kg", unitCost: 1200, reorderPoint: 2, reorderQty: 5 },
    { name: "Milk", category: "perishable", unitOfMeasure: "L", unitCost: 60, reorderPoint: 10, reorderQty: 20 },
    { name: "Bread", category: "dry", unitOfMeasure: "piece", unitCost: 40, reorderPoint: 10, reorderQty: 20 },
    { name: "Cheese", category: "perishable", unitOfMeasure: "kg", unitCost: 450, reorderPoint: 2, reorderQty: 5 },
    { name: "Pasta", category: "dry", unitOfMeasure: "kg", unitCost: 200, reorderPoint: 3, reorderQty: 5 },
    { name: "Tomato", category: "perishable", unitOfMeasure: "kg", unitCost: 30, reorderPoint: 5, reorderQty: 10 },
    { name: "Potato", category: "perishable", unitOfMeasure: "kg", unitCost: 30, reorderPoint: 5, reorderQty: 10 },
    { name: "Sugar", category: "dry", unitOfMeasure: "kg", unitCost: 45, reorderPoint: 2, reorderQty: 5 },
    { name: "Tea Leaves", category: "dry", unitOfMeasure: "kg", unitCost: 400, reorderPoint: 1, reorderQty: 2 },
    { name: "Lemon", category: "perishable", unitOfMeasure: "kg", unitCost: 120, reorderPoint: 2, reorderQty: 5 },
  ],
  menuItems: [
    // ── Hot Coffees ──────────────────────────────────────────────────────────
    {
      name: "Cappuccino",
      category: "Coffee",
      description: "Single shot espresso + steamed milk + thick foam. Italian classic.",
      price: 180,
      isVeg: true, isJain: false, isVegan: false,
      spiceLevel: "mild",
      allergens: ["dairy"],
      dietaryTags: ["veg", "contains-dairy"],
      station: "bar",
      prepTime: 5,
      recipeIngredients: [
        { name: "Coffee Beans", quantity: 0.015, unit: "kg" },
        { name: "Milk", quantity: 0.18, unit: "L" },
        { name: "Sugar", quantity: 0.005, unit: "kg" },
      ],
    },
    {
      name: "Latte",
      category: "Coffee",
      description: "Double shot espresso with silky steamed milk + light foam.",
      price: 200,
      isVeg: true, isJain: false, isVegan: false,
      spiceLevel: "mild",
      allergens: ["dairy"],
      dietaryTags: ["veg", "contains-dairy"],
      station: "bar",
      prepTime: 5,
      recipeIngredients: [
        { name: "Coffee Beans", quantity: 0.018, unit: "kg" },
        { name: "Milk", quantity: 0.22, unit: "L" },
        { name: "Sugar", quantity: 0.005, unit: "kg" },
      ],
    },
    {
      name: "Americano",
      category: "Coffee",
      description: "Espresso shots diluted with hot water. Strong + clean.",
      price: 150,
      isVeg: true, isJain: true, isVegan: true,
      spiceLevel: "mild",
      allergens: [],
      dietaryTags: ["veg", "vegan", "jain"],
      station: "bar",
      prepTime: 4,
      recipeIngredients: [
        { name: "Coffee Beans", quantity: 0.018, unit: "kg" },
        { name: "Sugar", quantity: 0.005, unit: "kg" },
      ],
    },
    // ── Cold Drinks ───────────────────────────────────────────────────────────
    {
      name: "Cold Coffee",
      category: "Cold Drinks",
      description: "Blended cold coffee with milk + ice cream. Topped with whipped cream.",
      price: 180,
      isVeg: true, isJain: false, isVegan: false,
      spiceLevel: "mild",
      allergens: ["dairy"],
      dietaryTags: ["veg", "contains-dairy"],
      station: "bar",
      prepTime: 5,
      recipeIngredients: [
        { name: "Coffee Beans", quantity: 0.015, unit: "kg" },
        { name: "Milk", quantity: 0.2, unit: "L" },
        { name: "Sugar", quantity: 0.01, unit: "kg" },
      ],
    },
    {
      name: "Iced Tea",
      category: "Cold Drinks",
      description: "Chilled black tea with lemon + mint. Refreshing summer drink.",
      price: 100,
      isVeg: true, isJain: true, isVegan: true,
      spiceLevel: "mild",
      allergens: [],
      dietaryTags: ["veg", "vegan", "jain"],
      station: "bar",
      prepTime: 5,
      recipeIngredients: [
        { name: "Tea Leaves", quantity: 0.005, unit: "kg" },
        { name: "Lemon", quantity: 0.02, unit: "kg" },
        { name: "Sugar", quantity: 0.01, unit: "kg" },
      ],
    },
    {
      name: "Lemonade",
      category: "Cold Drinks",
      description: "Fresh-squeezed lemon + mint + soda. Sweet + tangy.",
      price: 80,
      isVeg: true, isJain: true, isVegan: true,
      spiceLevel: "mild",
      allergens: [],
      dietaryTags: ["veg", "vegan", "jain"],
      station: "bar",
      prepTime: 4,
      recipeIngredients: [
        { name: "Lemon", quantity: 0.04, unit: "kg" },
        { name: "Sugar", quantity: 0.015, unit: "kg" },
      ],
    },
    // ── Sandwiches ────────────────────────────────────────────────────────────
    {
      name: "Veg Sandwich",
      category: "Sandwiches",
      description: "Triple-layered sandwich with cucumber + tomato + onion + cheese.",
      price: 120,
      isVeg: true, isJain: false, isVegan: false,
      spiceLevel: "mild",
      allergens: ["gluten", "dairy"],
      dietaryTags: ["veg", "contains-gluten", "contains-dairy"],
      station: "main",
      prepTime: 8,
      recipeIngredients: [
        { name: "Bread", quantity: 1, unit: "piece" },
        { name: "Cheese", quantity: 0.03, unit: "kg" },
        { name: "Tomato", quantity: 0.04, unit: "kg" },
      ],
    },
    {
      name: "Grilled Cheese Sandwich",
      category: "Sandwiches",
      description: "Molten cheese between toasted buttery bread. Pure comfort food.",
      price: 130,
      isVeg: true, isJain: false, isVegan: false,
      spiceLevel: "mild",
      allergens: ["gluten", "dairy"],
      dietaryTags: ["veg", "contains-gluten", "contains-dairy"],
      station: "main",
      prepTime: 6,
      recipeIngredients: [
        { name: "Bread", quantity: 1, unit: "piece" },
        { name: "Cheese", quantity: 0.05, unit: "kg" },
      ],
    },
    {
      name: "Veg Club Sandwich",
      category: "Sandwiches",
      description: "Triple-decker club with veg patty + cheese + salad + sauces. Served with fries.",
      price: 180,
      isVeg: true, isJain: false, isVegan: false,
      spiceLevel: "mild",
      allergens: ["gluten", "dairy"],
      dietaryTags: ["veg", "contains-gluten", "contains-dairy"],
      station: "main",
      prepTime: 10,
      recipeIngredients: [
        { name: "Bread", quantity: 1.5, unit: "piece" },
        { name: "Cheese", quantity: 0.04, unit: "kg" },
        { name: "Tomato", quantity: 0.05, unit: "kg" },
        { name: "Potato", quantity: 0.05, unit: "kg" },
      ],
    },
    // ── Pasta ─────────────────────────────────────────────────────────────────
    {
      name: "Pasta (Red Sauce)",
      category: "Pasta",
      description: "Penne in tangy tomato-basil sauce with herbs + parmesan.",
      price: 200,
      isVeg: true, isJain: false, isVegan: false,
      spiceLevel: "mild",
      allergens: ["gluten", "dairy"],
      dietaryTags: ["veg", "contains-gluten", "contains-dairy"],
      station: "main",
      prepTime: 12,
      recipeIngredients: [
        { name: "Pasta", quantity: 0.12, unit: "kg" },
        { name: "Tomato", quantity: 0.1, unit: "kg" },
        { name: "Cheese", quantity: 0.03, unit: "kg" },
      ],
    },
    {
      name: "Pasta (White Sauce)",
      category: "Pasta",
      description: "Penne in creamy white sauce with veggies + cheese.",
      price: 220,
      isVeg: true, isJain: false, isVegan: false,
      spiceLevel: "mild",
      allergens: ["gluten", "dairy"],
      dietaryTags: ["veg", "contains-gluten", "contains-dairy"],
      station: "main",
      prepTime: 12,
      recipeIngredients: [
        { name: "Pasta", quantity: 0.12, unit: "kg" },
        { name: "Cheese", quantity: 0.05, unit: "kg" },
        { name: "Milk", quantity: 0.05, unit: "L" },
      ],
    },
    // ── Snacks ─────────────────────────────────────────────────────────────────
    {
      name: "Veg Maggi",
      category: "Snacks",
      description: "Masala Maggi noodles with veggies. Indian hostel classic.",
      price: 90,
      isVeg: true, isJain: false, isVegan: false,
      spiceLevel: "mild",
      allergens: ["gluten"],
      dietaryTags: ["veg", "contains-gluten"],
      station: "main",
      prepTime: 6,
      recipeIngredients: [
        { name: "Tomato", quantity: 0.03, unit: "kg" },
        { name: "Potato", quantity: 0.05, unit: "kg" },
      ],
    },
    {
      name: "French Fries",
      category: "Snacks",
      description: "Crispy golden fries lightly salted. Regular size.",
      price: 110,
      isVeg: true, isJain: true, isVegan: true,
      spiceLevel: "mild",
      allergens: [],
      dietaryTags: ["veg", "vegan", "jain"],
      station: "fry",
      prepTime: 6,
      recipeIngredients: [
        { name: "Potato", quantity: 0.15, unit: "kg" },
      ],
    },
    {
      name: "Hash Brown",
      category: "Snacks",
      description: "Crispy fried potato patty. Perfect breakfast side.",
      price: 90,
      isVeg: true, isJain: true, isVegan: true,
      spiceLevel: "mild",
      allergens: [],
      dietaryTags: ["veg", "vegan", "jain"],
      station: "fry",
      prepTime: 6,
      recipeIngredients: [
        { name: "Potato", quantity: 0.12, unit: "kg" },
      ],
    },
    {
      name: "Chocolate Brownie",
      category: "Desserts",
      description: "Warm fudgy chocolate brownie. Served with a dusting of cocoa.",
      price: 150,
      isVeg: true, isJain: false, isVegan: false,
      spiceLevel: "mild",
      allergens: ["gluten", "dairy", "egg"],
      dietaryTags: ["veg", "contains-gluten", "contains-dairy"],
      station: "dessert",
      prepTime: 8,
      recipeIngredients: [
        { name: "Cheese", quantity: 0.005, unit: "kg" },
      ],
    },
  ],
}

// ─────────────────────────────────────────────────────────────────────────────
// 6. BAKERY — 15 menu items + 11 inventory items
// ─────────────────────────────────────────────────────────────────────────────
const bakery: CuisineTemplate = {
  name: "Bakery",
  slug: "bakery",
  description:
    "Puffs, rolls, croissants, muffins, donuts, cookies, bread loaves. Takeaway-friendly + high margin.",
  inventoryItems: [
    { name: "Refined Flour", category: "dry", unitOfMeasure: "kg", unitCost: 45, reorderPoint: 10, reorderQty: 25 },
    { name: "Butter", category: "perishable", unitOfMeasure: "kg", unitCost: 500, reorderPoint: 3, reorderQty: 5 },
    { name: "Sugar", category: "dry", unitOfMeasure: "kg", unitCost: 45, reorderPoint: 5, reorderQty: 10 },
    { name: "Eggs", category: "perishable", unitOfMeasure: "piece", unitCost: 7, reorderPoint: 30, reorderQty: 60 },
    { name: "Chocolate", category: "dry", unitOfMeasure: "kg", unitCost: 500, reorderPoint: 2, reorderQty: 5 },
    { name: "Yeast", category: "dry", unitOfMeasure: "kg", unitCost: 300, reorderPoint: 1, reorderQty: 2 },
    { name: "Milk", category: "perishable", unitOfMeasure: "L", unitCost: 60, reorderPoint: 5, reorderQty: 10 },
    { name: "Baking Powder", category: "dry", unitOfMeasure: "kg", unitCost: 200, reorderPoint: 1, reorderQty: 2 },
    { name: "Vanilla Essence", category: "dry", unitOfMeasure: "L", unitCost: 400, reorderPoint: 1, reorderQty: 2 },
    { name: "Cocoa Powder", category: "dry", unitOfMeasure: "kg", unitCost: 450, reorderPoint: 1, reorderQty: 2 },
    { name: "Cream", category: "perishable", unitOfMeasure: "L", unitCost: 300, reorderPoint: 2, reorderQty: 5 },
  ],
  menuItems: [
    // ── Puffs ─────────────────────────────────────────────────────────────────
    {
      name: "Veg Puff",
      category: "Puffs",
      description: "Flaky pastry stuffed with spicy mixed-veg filling. Hot + crisp.",
      price: 30,
      isVeg: true, isJain: false, isVegan: false,
      spiceLevel: "medium",
      allergens: ["gluten", "dairy"],
      dietaryTags: ["veg", "contains-gluten", "contains-dairy"],
      station: "main",
      prepTime: 8,
      recipeIngredients: [
        { name: "Refined Flour", quantity: 0.05, unit: "kg" },
        { name: "Butter", quantity: 0.015, unit: "kg" },
      ],
    },
    {
      name: "Egg Puff",
      category: "Puffs",
      description: "Flaky pastry with spiced boiled egg filling. Bakery classic.",
      price: 40,
      isVeg: false, isJain: false, isVegan: false,
      spiceLevel: "medium",
      allergens: ["gluten", "dairy", "egg"],
      dietaryTags: ["non-veg", "contains-gluten", "contains-egg"],
      station: "main",
      prepTime: 8,
      recipeIngredients: [
        { name: "Refined Flour", quantity: 0.05, unit: "kg" },
        { name: "Butter", quantity: 0.015, unit: "kg" },
        { name: "Eggs", quantity: 1, unit: "piece" },
      ],
    },
    {
      name: "Chicken Puff",
      category: "Puffs",
      description: "Flaky pastry with spicy shredded chicken filling.",
      price: 50,
      isVeg: false, isJain: false, isVegan: false,
      spiceLevel: "medium",
      allergens: ["gluten", "dairy", "egg"],
      dietaryTags: ["non-veg", "contains-gluten", "contains-egg"],
      station: "main",
      prepTime: 8,
      recipeIngredients: [
        { name: "Refined Flour", quantity: 0.05, unit: "kg" },
        { name: "Butter", quantity: 0.015, unit: "kg" },
        { name: "Eggs", quantity: 1, unit: "piece" },
      ],
    },
    // ── Rolls ─────────────────────────────────────────────────────────────────
    {
      name: "Veg Roll",
      category: "Rolls",
      description: "Soft roll wrapped around spiced veg filling. On-the-go snack.",
      price: 50,
      isVeg: true, isJain: false, isVegan: false,
      spiceLevel: "mild",
      allergens: ["gluten", "dairy"],
      dietaryTags: ["veg", "contains-gluten", "contains-dairy"],
      station: "main",
      prepTime: 8,
      recipeIngredients: [
        { name: "Refined Flour", quantity: 0.07, unit: "kg" },
        { name: "Butter", quantity: 0.01, unit: "kg" },
      ],
    },
    {
      name: "Chicken Roll",
      category: "Rolls",
      description: "Soft roll with spiced chicken filling. Popular evening snack.",
      price: 70,
      isVeg: false, isJain: false, isVegan: false,
      spiceLevel: "medium",
      allergens: ["gluten", "dairy", "egg"],
      dietaryTags: ["non-veg", "contains-gluten", "contains-egg"],
      station: "main",
      prepTime: 10,
      recipeIngredients: [
        { name: "Refined Flour", quantity: 0.07, unit: "kg" },
        { name: "Butter", quantity: 0.01, unit: "kg" },
        { name: "Eggs", quantity: 1, unit: "piece" },
      ],
    },
    // ── Croissants ────────────────────────────────────────────────────────────
    {
      name: "Croissant",
      category: "Croissants",
      description: "Buttery flaky French-style croissant. Plain + perfect with coffee.",
      price: 80,
      isVeg: true, isJain: false, isVegan: false,
      spiceLevel: "mild",
      allergens: ["gluten", "dairy"],
      dietaryTags: ["veg", "contains-gluten", "contains-dairy"],
      station: "main",
      prepTime: 5,
      recipeIngredients: [
        { name: "Refined Flour", quantity: 0.06, unit: "kg" },
        { name: "Butter", quantity: 0.025, unit: "kg" },
        { name: "Yeast", quantity: 0.002, unit: "kg" },
      ],
    },
    {
      name: "Chocolate Croissant",
      category: "Croissants",
      description: "Croissant with a chocolate filling. Sweet + buttery + flaky.",
      price: 110,
      isVeg: true, isJain: false, isVegan: false,
      spiceLevel: "mild",
      allergens: ["gluten", "dairy"],
      dietaryTags: ["veg", "contains-gluten", "contains-dairy"],
      station: "main",
      prepTime: 5,
      recipeIngredients: [
        { name: "Refined Flour", quantity: 0.06, unit: "kg" },
        { name: "Butter", quantity: 0.025, unit: "kg" },
        { name: "Chocolate", quantity: 0.03, unit: "kg" },
      ],
    },
    // ── Muffins ───────────────────────────────────────────────────────────────
    {
      name: "Chocolate Muffin",
      category: "Muffins",
      description: "Soft chocolate-chip muffin, baked fresh daily.",
      price: 70,
      isVeg: true, isJain: false, isVegan: false,
      spiceLevel: "mild",
      allergens: ["gluten", "dairy", "egg"],
      dietaryTags: ["veg", "contains-gluten", "contains-dairy"],
      station: "dessert",
      prepTime: 5,
      recipeIngredients: [
        { name: "Refined Flour", quantity: 0.06, unit: "kg" },
        { name: "Sugar", quantity: 0.025, unit: "kg" },
        { name: "Chocolate", quantity: 0.03, unit: "kg" },
        { name: "Eggs", quantity: 1, unit: "piece" },
      ],
    },
    {
      name: "Blueberry Muffin",
      category: "Muffins",
      description: "Soft muffin loaded with juicy blueberries.",
      price: 80,
      isVeg: true, isJain: false, isVegan: false,
      spiceLevel: "mild",
      allergens: ["gluten", "dairy", "egg"],
      dietaryTags: ["veg", "contains-gluten", "contains-dairy"],
      station: "dessert",
      prepTime: 5,
      recipeIngredients: [
        { name: "Refined Flour", quantity: 0.06, unit: "kg" },
        { name: "Sugar", quantity: 0.025, unit: "kg" },
        { name: "Eggs", quantity: 1, unit: "piece" },
      ],
    },
    // ── Donuts ────────────────────────────────────────────────────────────────
    {
      name: "Glazed Donut",
      category: "Donuts",
      description: "Classic raised donut with sweet sugar glaze.",
      price: 60,
      isVeg: true, isJain: false, isVegan: false,
      spiceLevel: "mild",
      allergens: ["gluten", "dairy", "egg"],
      dietaryTags: ["veg", "contains-gluten", "contains-dairy"],
      station: "dessert",
      prepTime: 6,
      recipeIngredients: [
        { name: "Refined Flour", quantity: 0.06, unit: "kg" },
        { name: "Sugar", quantity: 0.02, unit: "kg" },
        { name: "Yeast", quantity: 0.002, unit: "kg" },
      ],
    },
    {
      name: "Chocolate Donut",
      category: "Donuts",
      description: "Donut dipped in rich chocolate glaze + sprinkles.",
      price: 70,
      isVeg: true, isJain: false, isVegan: false,
      spiceLevel: "mild",
      allergens: ["gluten", "dairy", "egg"],
      dietaryTags: ["veg", "contains-gluten", "contains-dairy"],
      station: "dessert",
      prepTime: 6,
      recipeIngredients: [
        { name: "Refined Flour", quantity: 0.06, unit: "kg" },
        { name: "Sugar", quantity: 0.02, unit: "kg" },
        { name: "Chocolate", quantity: 0.02, unit: "kg" },
      ],
    },
    // ── Cookies + Cupcakes + Brownie + Bread Loaf ────────────────────────────
    {
      name: "Cupcake",
      category: "Cakes",
      description: "Vanilla cupcake with creamy frosting + sprinkle topping.",
      price: 60,
      isVeg: true, isJain: false, isVegan: false,
      spiceLevel: "mild",
      allergens: ["gluten", "dairy", "egg"],
      dietaryTags: ["veg", "contains-gluten", "contains-dairy"],
      station: "dessert",
      prepTime: 5,
      recipeIngredients: [
        { name: "Refined Flour", quantity: 0.05, unit: "kg" },
        { name: "Sugar", quantity: 0.025, unit: "kg" },
        { name: "Butter", quantity: 0.02, unit: "kg" },
        { name: "Eggs", quantity: 1, unit: "piece" },
      ],
    },
    {
      name: "Brownie",
      category: "Cakes",
      description: "Fudgy chocolate brownie, dense + chewy. Served warm.",
      price: 80,
      isVeg: true, isJain: false, isVegan: false,
      spiceLevel: "mild",
      allergens: ["gluten", "dairy", "egg"],
      dietaryTags: ["veg", "contains-gluten", "contains-dairy"],
      station: "dessert",
      prepTime: 6,
      recipeIngredients: [
        { name: "Refined Flour", quantity: 0.04, unit: "kg" },
        { name: "Chocolate", quantity: 0.05, unit: "kg" },
        { name: "Butter", quantity: 0.025, unit: "kg" },
        { name: "Eggs", quantity: 1, unit: "piece" },
      ],
    },
    {
      name: "Cookie",
      category: "Cookies",
      description: "Butter cookie with chocolate chips. Crisp outside, chewy inside.",
      price: 40,
      isVeg: true, isJain: false, isVegan: false,
      spiceLevel: "mild",
      allergens: ["gluten", "dairy", "egg"],
      dietaryTags: ["veg", "contains-gluten", "contains-dairy"],
      station: "dessert",
      prepTime: 5,
      recipeIngredients: [
        { name: "Refined Flour", quantity: 0.04, unit: "kg" },
        { name: "Butter", quantity: 0.02, unit: "kg" },
        { name: "Sugar", quantity: 0.015, unit: "kg" },
        { name: "Chocolate", quantity: 0.015, unit: "kg" },
      ],
    },
    {
      name: "Bread Loaf",
      category: "Bread",
      description: "Fresh white sandwich loaf, baked in-house. Sliced on request.",
      price: 80,
      isVeg: true, isJain: false, isVegan: false,
      spiceLevel: "mild",
      allergens: ["gluten", "dairy"],
      dietaryTags: ["veg", "contains-gluten", "contains-dairy"],
      station: "main",
      prepTime: 5,
      recipeIngredients: [
        { name: "Refined Flour", quantity: 0.4, unit: "kg" },
        { name: "Yeast", quantity: 0.005, unit: "kg" },
        { name: "Butter", quantity: 0.02, unit: "kg" },
      ],
    },
    {
      name: "Cinnamon Roll",
      category: "Pastry",
      description: "Sweet cinnamon-sugar swirled roll with cream cheese glaze.",
      price: 90,
      isVeg: true, isJain: false, isVegan: false,
      spiceLevel: "mild",
      allergens: ["gluten", "dairy"],
      dietaryTags: ["veg", "contains-gluten", "contains-dairy"],
      station: "dessert",
      prepTime: 5,
      recipeIngredients: [
        { name: "Refined Flour", quantity: 0.08, unit: "kg" },
        { name: "Sugar", quantity: 0.03, unit: "kg" },
        { name: "Butter", quantity: 0.02, unit: "kg" },
      ],
    },
  ],
}

// ─────────────────────────────────────────────────────────────────────────────
// Exports — template registry + lookup helper
// ─────────────────────────────────────────────────────────────────────────────

export const CUISINE_TEMPLATES: CuisineTemplate[] = [
  northIndian,
  southIndian,
  continental,
  qsrFastFood,
  cafe,
  bakery,
]

export const CUISINE_TEMPLATE_BY_SLUG: Record<string, CuisineTemplate> = {
  north_indian: northIndian,
  south_indian: southIndian,
  continental,
  qsr_fast_food: qsrFastFood,
  cafe,
  bakery,
}

/**
 * Returns the cuisine template for a given slug. Throws if the slug is unknown
 * (the API routes validate via zod first, but the service is defensive too).
 */
export function loadCuisineTemplate(slug: string): CuisineTemplate {
  const t = CUISINE_TEMPLATE_BY_SLUG[slug]
  if (!t) {
    throw new Error(`Unknown cuisine template: ${slug}`)
  }
  return t
}

/**
 * Returns a lightweight summary of all available templates (name + slug +
 * description + item count). Used by the GET /onboarding/templates route so
 * the frontend template-picker doesn't have to load the full template JSON.
 */
export function listCuisineTemplateSummaries(): Array<{
  slug: string
  name: string
  description: string
  menuItemCount: number
  inventoryItemCount: number
}> {
  return CUISINE_TEMPLATES.map((t) => ({
    slug: t.slug,
    name: t.name,
    description: t.description,
    menuItemCount: t.menuItems.length,
    inventoryItemCount: t.inventoryItems.length,
  }))
}

/**
 * Returns the default available-channels array (all 4 channels enabled).
 * Template items may omit availableChannels — this is the fallback.
 */
export function getDefaultAvailableChannels(): string[] {
  return [...ALL_CHANNELS]
}
