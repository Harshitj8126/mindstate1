// src/lib/admin/rbac-service.ts
//
// Admin Panel — Role-Based Access Control service.
// Enforces the 7 admin roles × 23 sections permission matrix.
// Used by every admin route handler via `assertCanAccess`.

import { db } from "../db"

// ─── Constants ─────────────────────────────────────────────────────────────

export const SECTIONS = [
  "dashboard",
  "tenants",
  "team",
  "support",
  "billing",
  "ai_employees",
  "copilot_tools",
  "asset_promos",
  "feature_flags",
  "audit_log",
  "impersonation",
  "analytics",
  "integrations",
  "onboarding",
  "compliance",
  "notifications",
  "white_label",
  "bulk",
  "kb",
  "reports",
  "incidents",
  "settings",
  "api_keys",
  "refund_policies",
  "grievances",
  "marketplace_orders",
] as const

export const ROLES = [
  "super_admin",
  "admin",
  "support_agent",
  "billing_agent",
  "onboarding_specialist",
  "compliance_officer",
  "engineering",
] as const

// ─── RBAC Matrix (7 roles × 23 sections) ──────────────────────────────────
// "read" | "write" | "none"

export const RBAC_MATRIX: Record<string, Record<string, "read" | "write" | "none">> = {
  super_admin: {
    dashboard: "write",
    tenants: "write", team: "write", support: "write", billing: "write",
    ai_employees: "write", copilot_tools: "write", asset_promos: "write", feature_flags: "write",
    audit_log: "read", impersonation: "write", analytics: "read", integrations: "write",
    onboarding: "write", compliance: "write", notifications: "write", white_label: "write",
    bulk: "write", kb: "write", reports: "write", incidents: "write", settings: "write",
    api_keys: "write",
    refund_policies: "write",
    grievances: "write",
    marketplace_orders: "write",
  },
  admin: {
    dashboard: "read",
    tenants: "read", team: "read", support: "write", billing: "read",
    ai_employees: "read", copilot_tools: "read", asset_promos: "write", feature_flags: "none",
    audit_log: "read", impersonation: "none", analytics: "read", integrations: "none",
    onboarding: "read", compliance: "none", notifications: "read", white_label: "none",
    bulk: "none", kb: "write", reports: "read", incidents: "read", settings: "read",
    api_keys: "read",
    refund_policies: "read",
    grievances: "read",
    marketplace_orders: "read",
  },
  support_agent: {
    dashboard: "read",
    tenants: "read", team: "none", support: "write", billing: "none",
    ai_employees: "none", copilot_tools: "none", asset_promos: "none", feature_flags: "none",
    audit_log: "none", impersonation: "write", analytics: "read", integrations: "none",
    onboarding: "none", compliance: "none", notifications: "read", white_label: "none",
    bulk: "none", kb: "write", reports: "read", incidents: "none", settings: "none",
    api_keys: "none",
    refund_policies: "none",
    grievances: "read",
    marketplace_orders: "none",
  },
  billing_agent: {
    dashboard: "read",
    tenants: "read", team: "none", support: "none", billing: "write",
    ai_employees: "none", copilot_tools: "none", asset_promos: "none", feature_flags: "none",
    audit_log: "none", impersonation: "none", analytics: "read", integrations: "none",
    onboarding: "none", compliance: "none", notifications: "read", white_label: "none",
    bulk: "none", kb: "write", reports: "read", incidents: "none", settings: "none",
    api_keys: "read",
    refund_policies: "read",
    grievances: "none",
    marketplace_orders: "read",
  },
  onboarding_specialist: {
    dashboard: "read",
    tenants: "read", team: "none", support: "none", billing: "none",
    ai_employees: "none", copilot_tools: "none", asset_promos: "none", feature_flags: "none",
    audit_log: "none", impersonation: "write", analytics: "read", integrations: "none",
    onboarding: "write", compliance: "none", notifications: "read", white_label: "none",
    bulk: "none", kb: "write", reports: "read", incidents: "none", settings: "none",
    api_keys: "none",
    refund_policies: "none",
    grievances: "none",
    marketplace_orders: "none",
  },
  compliance_officer: {
    dashboard: "read",
    tenants: "read", team: "none", support: "none", billing: "read",
    ai_employees: "none", copilot_tools: "none", asset_promos: "read", feature_flags: "none",
    audit_log: "read", impersonation: "none", analytics: "read", integrations: "none",
    onboarding: "none", compliance: "write", notifications: "read", white_label: "none",
    bulk: "none", kb: "write", reports: "read", incidents: "read", settings: "none",
    api_keys: "read",
    refund_policies: "read",
    grievances: "read",
    marketplace_orders: "read",
  },
  engineering: {
    dashboard: "read",
    tenants: "read", team: "none", support: "none", billing: "none",
    ai_employees: "write", copilot_tools: "write", asset_promos: "none", feature_flags: "write",
    audit_log: "read", impersonation: "none", analytics: "read", integrations: "write",
    onboarding: "none", compliance: "none", notifications: "write", white_label: "none",
    bulk: "none", kb: "write", reports: "read", incidents: "write", settings: "none",
    api_keys: "write",
    refund_policies: "write",
    grievances: "write",
    marketplace_orders: "write",
  },
}

// ─── Permission check ──────────────────────────────────────────────────────

export function canAccess(adminUser: { role: string }, section: string, level: "read" | "write"): boolean {
  // super_admin has full access
  if (adminUser.role === "super_admin") return true
  const rolePerms = RBAC_MATRIX[adminUser.role]
  if (!rolePerms) return false
  const perm = rolePerms[section]
  if (perm === "none" || perm === undefined) return false
  if (perm === "read" && level === "write") return false
  // perm === "write" → both read + write allowed
  // perm === "read" → only read allowed
  return true
}

export function assertCanAccess(adminUser: { role: string }, section: string, level: "read" | "write"): void {
  if (!canAccess(adminUser, section, level)) {
    throw new Error(`Permission denied: role "${adminUser.role}" cannot ${level} section "${section}"`)
  }
}

// ─── Effective permissions (for UI) ────────────────────────────────────────

export function getEffectivePermissions(adminUser: { role: string }): Record<string, "read" | "write" | "none"> {
  if (adminUser.role === "super_admin") {
    const all: Record<string, "read" | "write" | "none"> = {}
    for (const s of SECTIONS) all[s] = "write"
    return all
  }
  return RBAC_MATRIX[adminUser.role] || {}
}

export function getSectionsForRole(role: string): string[] {
  if (role === "super_admin") return [...SECTIONS]
  const perms = RBAC_MATRIX[role]
  if (!perms) return []
  return Object.keys(perms).filter((s) => perms[s] !== "none")
}

// ─── Seed default roles ────────────────────────────────────────────────────

export async function seedDefaultRoles(): Promise<void> {
  for (const role of ROLES) {
    const permissions = RBAC_MATRIX[role]
    await db.adminRole.upsert({
      where: { name: role },
      update: { permissions: JSON.stringify(permissions) },
      create: {
        name: role,
        description: `${role} role (auto-seeded)`,
        permissions: JSON.stringify(permissions),
        isDefault: role === "admin",
      },
    })
  }
}
