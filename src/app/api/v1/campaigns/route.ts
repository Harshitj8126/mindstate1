import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import {
  createCampaignSequence,
  listCampaignSequences,
  createCampaignFromTemplate,
  getTemplatesForIndustry,
  CAMPAIGN_TEMPLATES,
  type CampaignStep,
} from "@/lib/campaign-engine"
import { z } from "zod"

// ─── GET /api/v1/campaigns ───────────────────────────────────────────────────
// Returns the list of campaigns for the tenant. Optional `status` filter.
// Also returns the available pre-built templates so the dashboard can render
// the "Use Template" gallery without an extra round-trip.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const status = req.nextUrl.searchParams.get("status") || undefined
  const limit = Math.min(100, Math.max(1, Number(req.nextUrl.searchParams.get("limit") || 100)))

  const campaigns = await listCampaignSequences(ctx.tenant.id, status, limit)

  // Filter templates by the tenant's business type when possible, otherwise
  // return all templates so the owner can pick any industry.
  const industry = ctx.tenant.businessType
  const templatesForIndustry = getTemplatesForIndustry(industry)
  const templates = templatesForIndustry.length > 0 ? templatesForIndustry : CAMPAIGN_TEMPLATES

  return json({ campaigns, total: campaigns.length, templates })
}

// ─── POST /api/v1/campaigns ──────────────────────────────────────────────────
// Create a new campaign sequence. Body shapes:
//   1. { name, description?, steps: [{stepNumber, delayHours, messageTemplate, channel, condition?}], status? }
//   2. { templateId, name?, description?, status? } — clone from a pre-built template
const stepSchema = z.object({
  stepNumber: z.number().int().min(1),
  delayHours: z.number().min(0),
  messageTemplate: z.string().min(1).max(2000),
  channel: z.enum(["whatsapp", "sms", "widget"]).default("whatsapp"),
  condition: z.enum(["previous_read", "previous_replied"]).optional(),
})

const createSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  description: z.string().max(500).optional(),
  steps: z.array(stepSchema).min(1).max(20).optional(),
  status: z.enum(["draft", "active"]).default("draft"),
  templateId: z.string().optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const body = await req.json().catch(() => ({}))
  const parsed = createSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  try {
    if (parsed.data.templateId) {
      const result = await createCampaignFromTemplate(ctx.tenant.id, parsed.data.templateId, {
        name: parsed.data.name,
        description: parsed.data.description,
        status: parsed.data.status,
      })
      await logEvent({
        tenantId: ctx.tenant.id,
        eventType: "session_started",
        properties: {
          action: "campaign_created_from_template",
          templateId: parsed.data.templateId,
          campaignSequenceId: result.campaign.id,
        },
      }).catch(() => {})
      return json({ campaign: result.campaign, steps: result.steps }, 201)
    }

    if (!parsed.data.name) return errorResponse("name is required", 422)
    if (!parsed.data.steps) return errorResponse("steps are required (or use templateId)", 422)

    const result = await createCampaignSequence(ctx.tenant.id, {
      name: parsed.data.name,
      description: parsed.data.description,
      steps: parsed.data.steps as CampaignStep[],
      status: parsed.data.status,
    })
    return json({ campaign: result.campaign, steps: result.steps }, 201)
  } catch (e: any) {
    return errorResponse(e?.message || "Failed to create campaign", 500)
  }
}
