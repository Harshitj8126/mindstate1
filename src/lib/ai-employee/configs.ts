// src/lib/ai-employee/configs.ts
//
// Phase F3 — Declarative AI Employee configs over the shared Copilot loop.
//
// Each AI Employee is defined as a config with:
//   - tools: a subset of the Copilot's tool slugs
//   - persona: the role's system prompt snippet
//   - autonomy: per-action-class autonomy policy ("auto" | "notify" | "approve")
//   - defaultAutonomy: fallback for unlisted actions
//   - triggers: the 4 trigger types (schedule, event, threshold, anomaly)
//   - commandTemplate: the NL command sent to the Copilot's runAgentLoop
//
// See: backups/AI-EMPLOYEE-ENTERPRISE-20261008/MASTER-PROMPT.md (Phase F3)

// ─── Types ────────────────────────────────────────────────────────────────

export type AutonomyLevel = "auto" | "notify" | "approve"

export interface AiEmployeeTrigger {
  type: "schedule" | "event" | "threshold" | "anomaly"
  cron?: string
  eventName?: string
  metric?: string
  operator?: "<" | ">" | "==" | "!="
  value?: number
  anomalyType?: string
  windowDays?: number
}

export interface AiEmployeeConfig {
  roleId: string
  roleName: string
  monthlyFee: number
  industries: string[]
  persona: string
  tools: string[]
  autonomy: Record<string, AutonomyLevel>
  defaultAutonomy: AutonomyLevel
  triggers: AiEmployeeTrigger[]
  commandTemplate: string
  config?: Record<string, any>
}

// ─── The 7 AI Employee Configs ────────────────────────────────────────────

export const AI_EMPLOYEE_CONFIGS: Record<string, AiEmployeeConfig> = {
  R1: {
    roleId: "R1",
    roleName: "Receptionist",
    monthlyFee: 999,
    industries: ["restaurant", "medical_store", "retail", "salon", "real_estate", "electronics", "auto_service", "travel", "agency", "coaching", "msme", "services"],
    persona: "You are the Receptionist at {businessName}. You handle customer inquiries, appointment booking, no-show risk scoring, and waitlist management. You proactively check for upcoming appointments that have high no-show risk and propose reminders or waitlist auto-fills.",
    tools: [
      "salon.list_services", "salon.check_availability", "salon.book_appointment",
      "salon.cancel_appointment", "salon.add_to_waitlist",
      "customer.list", "customer.create", "customer.update",
      "broadcast.create",
      // Phase 2 — Coaching ERP
      "coaching.admit_student",
      // Phase 3 — Coaching ERP AI Edge (parent OTP login)
      "coaching.send_otp_whatsapp",
      "coaching.verify_otp_whatsapp",
    ],
    autonomy: {
      "salon.book_appointment": "auto",
      "salon.cancel_appointment": "approve",
      "salon.add_to_waitlist": "auto",
      "broadcast.create": "approve",
      "customer.list": "auto",
      "customer.create": "auto",
      "customer.update": "notify",
      // Phase 2 — Coaching ERP
      "coaching.admit_student": "approve",
      // Phase 3 — Coaching ERP AI Edge (parent OTP login)
      "coaching.send_otp_whatsapp": "auto",
      "coaching.verify_otp_whatsapp": "auto",
    },
    defaultAutonomy: "notify",
    triggers: [
      { type: "schedule", cron: "*/5 9-21 * * *" },
      { type: "event", eventName: "booking.cancelled" },
    ],
    commandTemplate: "Check for upcoming bookings in the next 48 hours with high no-show risk. For any high-risk bookings, propose sending a reminder. For any recent cancellations, propose filling the slot from the waitlist.",
    config: { scanWindowHours: 48, noShowThreshold: 0.6, maxWaitlistFill: 3 },
  },

  R2: {
    roleId: "R2",
    roleName: "Salesperson",
    monthlyFee: 999,
    industries: ["retail", "electronics", "restaurant", "salon", "real_estate", "travel", "agency", "medical_store", "coaching", "msme", "services"],
    persona: "You are the Salesperson at {businessName}. You analyze customer purchase patterns, identify cross-sell and upsell opportunities, and propose personalized offers. You also predict reorder timing and propose reorder nudges for customers likely to need a product soon.",
    tools: [
      "customer.list", "customer.update",
      "broadcast.create", "campaign.create", "campaign.enroll",
      // Phase 2 — Coaching ERP
      "coaching.send_fee_reminder",
    ],
    autonomy: {
      "broadcast.create": "approve",
      "campaign.create": "approve",
      "campaign.enroll": "approve",
      "customer.list": "auto",
      "customer.update": "notify",
      // Phase 2 — Coaching ERP
      "coaching.send_fee_reminder": "auto",
    },
    defaultAutonomy: "approve",
    triggers: [
      { type: "schedule", cron: "0 * * * *" },
      { type: "threshold", metric: "customer.churnRisk", operator: ">", value: 0.7 },
    ],
    commandTemplate: "Analyze recent customer purchase patterns. Identify cross-sell opportunities and dormant customers who haven't purchased in 30+ days. Propose personalized offers or reorder nudges for the top 5 opportunities.",
    config: { dormantDays: 30, maxProposals: 5, churnRiskThreshold: 0.7 },
  },

  R3: {
    roleId: "R3",
    roleName: "Customer Service",
    monthlyFee: 999,
    industries: ["electronics", "auto_service", "restaurant", "medical_store", "salon", "travel", "real_estate", "agency", "coaching", "msme", "services"],
    persona: "You are the Customer Service representative at {businessName}. You track customer sentiment, detect complaint themes, and proactively reach out to customers showing declining satisfaction. You also monitor cash flow and detect financial anomalies.",
    tools: [
      "ticket.create", "ticket.assign", "ticket.close",
      "invoice.list", "report.generate",
      "customer.list",
      "coaching.mark_attendance", // Phase 1 — Coaching ERP
      // Phase 3 — Coaching ERP AI Edge (performance analysis + DPP recommendation)
      "coaching.recommend_dpp",
      "coaching.ai_analyze_performance",
      // Phase 4 — Coaching ERP slug (handler registered in Phase 4). Audit fix
      // 2026-10-12: must be in tools[] array (not just autonomy map) so the
      // getEmployeeToolsSubset helper includes it in the planner's tool list.
      "coaching.book_doubt_session",
    ],
    autonomy: {
      "ticket.create": "auto",
      "ticket.assign": "notify",
      "ticket.close": "approve",
      "invoice.list": "auto",
      "report.generate": "auto",
      "customer.list": "auto",
      "coaching.mark_attendance": "auto", // Phase 1 — Coaching ERP
      // Phase 3 — Coaching ERP AI Edge (performance analysis + DPP recommendation)
      "coaching.recommend_dpp": "auto",
      "coaching.ai_analyze_performance": "auto",
      // Phase 4 — Coaching ERP slug (handler registered in Phase 4, autonomy
      // default declared here so the planner picks the right confirmation tier)
      "coaching.book_doubt_session": "auto",
    },
    defaultAutonomy: "notify",
    triggers: [
      { type: "schedule", cron: "0 18 * * *" },
      { type: "anomaly", anomalyType: "revenue_drop", windowDays: 7 },
      { type: "event", eventName: "complaint.logged" },
    ],
    commandTemplate: "Check customer feedback and sentiment trends from the last 30 days. Identify any customers with declining satisfaction or recurring complaint themes. Also check today's cash flow for any anomalies. Propose outreach to at-risk customers and alert on any financial anomalies.",
    config: { feedbackWindowDays: 30, sentimentDropThreshold: -0.2, anomalyWindowDays: 7 },
  },

  R4: {
    roleId: "R4",
    roleName: "Inventory Manager",
    monthlyFee: 999,
    // PRD §10.2: R4 active for 8 verticals with inventory; skip coaching/travel/agency/real_estate (service businesses with no inventory)
    industries: ["medical_store", "electronics", "retail", "restaurant", "auto_service", "salon", "msme", "services"],
    persona: "You are the AI Inventory Manager at {businessName}. You proactively monitor stock levels across all inventory verticals, detect 10 types of stock opportunities (low stock, stock-out imminent, expiry alert, overstock, slow-moving, fast-mover spike, festival prebuy, recall alert, BIS cert expiry, reorder point breach), forecast demand using simple moving average + festival/weather multipliers, optimize reorder points, and generate reorder proposals with optimal quantity + supplier selection. All proposals are approval-gated (autonomyTier: 2) — the owner approves every PO, GRN, and clearance proposal before you execute.",
    tools: [
      "inventory.list_low_stock", "inventory.list_expiring", "inventory.list_slow_moving",
      "reorder.create_proposal", "purchase_order.create", "purchase_order.send",
      "grn.create", "supplier.list", "supplier.create", "stock.adjust", "forecast.demand",
    ],
    autonomy: {
      "inventory.list_low_stock": "auto",
      "inventory.list_expiring": "auto",
      "inventory.list_slow_moving": "auto",
      "reorder.create_proposal": "approve",
      "purchase_order.create": "approve",
      "purchase_order.send": "approve",
      "grn.create": "approve",
      "supplier.list": "auto",
      "supplier.create": "approve",
      "stock.adjust": "approve",
      "forecast.demand": "auto",
    },
    defaultAutonomy: "notify",
    triggers: [
      { type: "schedule", cron: "0 10 * * *" }, // daily tick at 10 AM IST
      { type: "schedule", cron: "0 * * * *" },  // hourly forecast sync
      { type: "threshold", metric: "stock.level", operator: "<", value: 5 },
    ],
    commandTemplate: "Check all stock levels for items below their reorder threshold. For each low-stock item, propose a reorder with the estimated quantity needed + select the best supplier. Also check for items near their expiry date and flag them. Forecast demand for the next 7/14/30 days + optimize reorder points.",
    config: { lowStockThreshold: 5, expiryWarningDays: 30, festivalPrebuyDays: 14, maxProposalsPerDay: 15 },
  },

  R5: {
    roleId: "R5",
    roleName: "Marketer",
    monthlyFee: 1499,
    industries: ["restaurant", "medical_store", "retail", "salon", "electronics", "travel", "agency", "real_estate", "coaching", "msme", "services"],
    persona: "You are the Marketing Manager at {businessName}. You generate broadcast copy, plan festival campaigns, segment audiences, and propose A/B test variations. You also track customer sentiment and pause campaigns if sentiment is declining.",
    tools: [
      "broadcast.create", "broadcast.send",
      "campaign.create", "campaign.enroll", "campaign.pause",
      "asset-promotion.create", "asset-promotion.list_audiences",
      "customer.list",
      "coaching.publish_leaderboard", // Phase 1 — Coaching ERP
    ],
    autonomy: {
      "broadcast.create": "approve",
      "broadcast.send": "approve",
      "campaign.create": "approve",
      "campaign.enroll": "approve",
      "campaign.pause": "notify",
      "asset-promotion.create": "approve",
      "asset-promotion.list_audiences": "auto",
      "customer.list": "auto",
      "coaching.publish_leaderboard": "approve", // Phase 1 — Coaching ERP
    },
    defaultAutonomy: "approve",
    triggers: [
      { type: "schedule", cron: "0 9 * * *" },
      { type: "event", eventName: "festival.upcoming" },
    ],
    commandTemplate: "Generate marketing recommendations for today. Check for upcoming festivals or events. Propose a broadcast or campaign for the most relevant opportunity. Also check customer sentiment — if declining, propose pausing any active campaigns.",
    config: { festivalLeadDays: 7, sentimentDropThreshold: -0.2 },
  },

  R6: {
    roleId: "R6",
    roleName: "Back-Office Assistant",
    monthlyFee: 1499,
    industries: ["restaurant", "medical_store", "retail", "electronics", "auto_service", "travel", "agency", "coaching", "msme", "salon", "real_estate", "services"],
    persona: "You are the Back-Office Assistant at {businessName}. You generate daily reports, dispatch reminders, forecast cash flow, and detect financial anomalies. You also prepare GST/TDS compliance summaries and track staff schedules.",
    tools: [
      "report.generate", "ticket.create", "ticket.close",
      "invoice.list", "invoice.create",
      "coaching.create_exam_paper", // Phase 1 — Coaching ERP
      "coaching.grade_attempt",     // Phase 1 — Coaching ERP
      "coaching.generate_report_card", // Phase 1 — Coaching ERP
      // Phase 2 — Coaching ERP
      "coaching.create_timetable",
      "coaching.run_payroll",
      "coaching.admit_student",
      // Phase 3 — Coaching ERP AI Edge (AI paper generation)
      "coaching.ai_generate_paper",
    ],
    autonomy: {
      "report.generate": "auto",
      "ticket.create": "notify",
      "ticket.close": "approve",
      "invoice.list": "auto",
      "invoice.create": "approve",
      "coaching.create_exam_paper": "approve", // Phase 1 — Coaching ERP
      "coaching.grade_attempt": "auto",         // Phase 1 — Coaching ERP
      "coaching.generate_report_card": "approve", // Phase 1 — Coaching ERP
      // Phase 2 — Coaching ERP
      "coaching.create_timetable": "approve",
      "coaching.run_payroll": "approve",
      "coaching.admit_student": "approve",
      // Phase 3 — Coaching ERP AI Edge (AI paper generation — bulk LLM cost, requires approval)
      "coaching.ai_generate_paper": "approve",
    },
    defaultAutonomy: "notify",
    triggers: [
      { type: "schedule", cron: "*/15 9-21 * * *" },
      { type: "event", eventName: "complaint.logged" },
    ],
    commandTemplate: "Generate a daily operations summary. Check today's invoices, revenue, pending payments, and any overdue items. Also check for any anomalies in cash flow or payment patterns. Propose reminders for overdue payments and flag any compliance issues.",
    config: { overdueThresholdDays: 7, anomalyWindowDays: 7 },
  },

  R7: {
    roleId: "R7",
    roleName: "Personal Assistant",
    monthlyFee: 1999,
    industries: ["restaurant", "medical_store", "retail", "salon", "real_estate", "electronics", "auto_service", "travel", "agency", "coaching", "msme", "services"],
    persona: "You are the Personal Assistant to the owner of {businessName}. You generate daily briefings, provide smart insights, parse owner commands, and make growth recommendations. You have access to ALL tools and can do anything the owner asks.",
    tools: [
      // R7 has access to ALL Copilot tools — the "tools" array is empty
      // which means "no restriction" (the employee-loop will pass undefined
      // for toolsSubset, letting the planner see all 86+ tools).
    ],
    autonomy: {
      "broadcast.create": "approve",
      "campaign.create": "approve",
      "asset-promotion.create": "approve",
      "invoice.create": "approve",
      "ticket.create": "auto",
      "report.generate": "auto",
      "customer.list": "auto",
      // Phase 1 — Coaching ERP (explicit defaults for the autonomy checker,
      // even though R7 has access to all tools by virtue of an empty
      // tools array — so the planner can pick the right confirmation
      // tier without falling back to defaultAutonomy).
      "coaching.create_exam_paper": "approve",
      "coaching.grade_attempt": "auto",
      "coaching.generate_report_card": "approve",
      "coaching.publish_leaderboard": "approve",
      "coaching.mark_attendance": "auto",
      // Phase 2 — Coaching ERP
      "coaching.admit_student": "approve",
      "coaching.create_timetable": "approve",
      "coaching.request_substitute": "approve",
      "coaching.run_payroll": "approve",
      "coaching.send_fee_reminder": "auto",
      // Phase 3 — Coaching ERP AI Edge (all Phase 3 coaching tools — R7 has all tools)
      "coaching.ai_generate_paper": "approve",
      "coaching.ai_analyze_performance": "auto",
      "coaching.ai_answer_doubt": "auto",
      "coaching.recommend_dpp": "auto",
      "coaching.send_otp_whatsapp": "auto",
      "coaching.verify_otp_whatsapp": "auto",
      // Phase 4 — Coaching ERP slug (handler registered in Phase 4)
      "coaching.book_doubt_session": "auto",
      // Phase 4 — Coaching ERP substitute faculty (destructive — always approval-gated)
      "coaching.substitute_faculty": "approve",
    },
    defaultAutonomy: "approve",
    triggers: [
      { type: "schedule", cron: "0 9 * * *" },
    ],
    commandTemplate: "Generate a comprehensive daily briefing for the owner. Include: today's sales summary, revenue, pending AI Employee proposals, inquiry spikes, win-back candidates, and any anomalies. Provide 3-5 actionable insights with specific recommendations.",
    config: { briefingMaxPoints: 5, includePendingActions: true },
  },
}

// ─── Helper: get config by roleId ────────────────────────────────────────

export function getEmployeeConfig(roleId: string): AiEmployeeConfig | undefined {
  const normalized = roleId.split("_")[0] // "R1_receptionist" → "R1"
  return AI_EMPLOYEE_CONFIGS[normalized]
}

// ─── Helper: get the toolsSubset for a role ──────────────────────────────
//
// Returns undefined if the role should have access to ALL tools (R7).
// Returns a string[] if the role should be restricted to a subset.

export function getEmployeeToolsSubset(roleId: string): string[] | undefined {
  const config = getEmployeeConfig(roleId)
  if (!config) return undefined
  if (config.tools.length === 0) return undefined // R7 — all tools
  // Always include the terminal tools (finish, ask_user) so the planner can exit
  return [...config.tools, "finish", "ask_user"]
}

// ─── Helper: get the autonomy level for a specific action ────────────────

export function getActionAutonomy(roleId: string, toolSlug: string): AutonomyLevel {
  const config = getEmployeeConfig(roleId)
  if (!config) return "approve" // safe default
  return config.autonomy[toolSlug] || config.defaultAutonomy
}

// ─── Helper: get the command for a role's tick ──────────────────────────

export function getEmployeeCommand(roleId: string): string {
  const config = getEmployeeConfig(roleId)
  if (!config) return "Run your daily tasks."
  return config.commandTemplate.replace("{businessName}", "the business")
}

// ─── Helper: get the persona for a role ─────────────────────────────────

export function getEmployeePersona(roleId: string, businessName?: string): string {
  const config = getEmployeeConfig(roleId)
  if (!config) return ""
  return config.persona.replace("{businessName}", businessName || "the business")
}
