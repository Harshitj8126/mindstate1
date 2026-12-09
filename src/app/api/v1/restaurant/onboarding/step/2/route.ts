import { NextRequest } from "next/server"
import { z } from "zod"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { completeStep2 } from "@/lib/restaurant-erp/onboarding-service"
import { CUISINE_TEMPLATE_BY_SLUG } from "@/lib/restaurant-erp/cuisine-templates"

// ─── POST /api/v1/restaurant/onboarding/step/2 ───────────────────────────────
// PRD §19 Step 2 — Menu Import.
//   Body: { templateCuisine?: "north_indian"|"south_indian"|"continental"|
//                              "qsr_fast_food"|"cafe"|"bakery",
//           uploadedMenu?: [...], uploadedInventory?: [...] }
//
// One of templateCuisine OR uploadedMenu must be provided. The route zod-
// validates both shapes and dispatches to completeStep2, which creates
// inventory items first then menu items (with recipeIngredients names →
// inventoryIds resolution + recipeCost recompute).
const uploadedIngredientSchema = z.object({
  name: z.string().min(1),
  quantity: z.number().min(0),
  unit: z.string().min(1),
})

const uploadedMenuItemSchema = z.object({
  name: z.string().min(1),
  category: z.string().optional(),
  description: z.string().optional(),
  price: z.number().min(0),
  isVeg: z.boolean().optional(),
  station: z.string().optional(),
  prepTime: z.number().int().min(0).optional(),
  recipeIngredients: z.array(uploadedIngredientSchema).optional(),
  allergens: z.array(z.string()).optional(),
  dietaryTags: z.array(z.string()).optional(),
  spiceLevel: z.string().optional(),
})

const uploadedInventorySchema = z.object({
  name: z.string().min(1),
  category: z.string().optional(),
  unitOfMeasure: z.string().optional(),
  unitCost: z.number().min(0),
  reorderPoint: z.number().min(0).optional(),
  reorderQty: z.number().min(0).optional(),
})

const step2Schema = z
  .object({
    templateCuisine: z.string().optional(),
    uploadedMenu: z.array(uploadedMenuItemSchema).optional(),
    uploadedInventory: z.array(uploadedInventorySchema).optional(),
  })
  .refine(
    (d) => Boolean(d.templateCuisine) || (d.uploadedMenu && d.uploadedMenu.length > 0),
    "Provide either templateCuisine or a non-empty uploadedMenu"
  )
  .refine(
    (d) => !(d.templateCuisine && d.uploadedMenu && d.uploadedMenu.length > 0),
    "Provide EITHER templateCuisine OR uploadedMenu — not both"
  )
  .refine(
    (d) => !d.templateCuisine || Boolean(CUISINE_TEMPLATE_BY_SLUG[d.templateCuisine]),
    "Unknown cuisine template slug"
  )

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse(
      "Restaurant onboarding is only available for restaurant businesses",
      403
    )
  }

  const body = await req.json().catch(() => ({}))
  const parsed = step2Schema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(
      parsed.error.issues[0]?.message || "Invalid step-2 input",
      422
    )
  }

  try {
    const result = await completeStep2(ctx.tenant.id, parsed.data)

    await logEvent({
      tenantId: ctx.tenant.id,
      eventType: "restaurant_onboarding_step2_complete",
      properties: {
        inventoryCreated: result.inventoryCreated,
        menuCreated: result.menuCreated,
        templateCuisine: parsed.data.templateCuisine ?? null,
      },
    }).catch(() => {})

    return json({ result }, 200)
  } catch (err: any) {
    console.error("[onboarding][step2] error:", err)
    return errorResponse(
      err.message || "Failed to complete onboarding step 2",
      500
    )
  }
}
