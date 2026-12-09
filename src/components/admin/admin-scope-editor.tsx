"use client"

// src/components/admin/admin-scope-editor.tsx
//
// Reusable component for editing the admin `scope` JSON shape:
//   {
//     allowedSections: string[] | null,
//     allowedVerticals: string[] | null,
//     maskedPII: boolean,
//     ipAllowlist: string[]
//   }
//
// Used by:
//   - src/app/admin/team/page.tsx (invite + edit dialogs)
//
// When all fields are at their "no restriction" defaults (null, null, false, []),
// the resulting scope is `null` (super_admin-equivalent for that role).

import { useState } from "react"
import { ChevronDown, ChevronRight, Shield } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { cn } from "@/lib/utils"

export interface AdminScope {
  allowedSections?: string[] | null
  allowedVerticals?: string[] | null
  maskedPII?: boolean
  ipAllowlist?: string[]
}

export const ALL_ADMIN_SECTIONS = [
  "dashboard", "tenants", "team", "support", "billing",
  "ai_employees", "copilot_tools", "asset_promos", "feature_flags",
  "audit_log", "impersonation", "analytics", "integrations",
  "onboarding", "compliance", "notifications", "white_label",
  "bulk", "kb", "reports", "incidents", "settings", "api_keys",
] as const

export const ALL_ADMIN_VERTICALS = [
  "salon", "restaurant", "clinic", "retail", "coaching",
  "real_estate", "delivery", "msme", "services", "other",
] as const

export function emptyAdminScope(): AdminScope {
  return {
    allowedSections: null,
    allowedVerticals: null,
    maskedPII: false,
    ipAllowlist: [],
  }
}

interface Props {
  scope: AdminScope | null
  onChange: (scope: AdminScope | null) => void
  roleName?: string
}

export function AdminScopeEditor({ scope, onChange, roleName }: Props) {
  const [expanded, setExpanded] = useState(false)

  // Treat null scope as "no restrictions" — same as all-empty
  const current: AdminScope = scope || emptyAdminScope()

  const toggleSection = (section: string) => {
    const currentSections = current.allowedSections || null
    if (currentSections === null) {
      // was "all" → now restrict to all-but-this
      const next = ALL_ADMIN_SECTIONS.filter((s) => s !== section)
      onChange({ ...current, allowedSections: next })
    } else if (currentSections.includes(section)) {
      const next = currentSections.filter((s) => s !== section)
      onChange({ ...current, allowedSections: next.length === 0 ? null : next })
    } else {
      const next = [...currentSections, section]
      // If next contains all sections, treat as null (= all)
      const isAll = ALL_ADMIN_SECTIONS.every((s) => next.includes(s))
      onChange({ ...current, allowedSections: isAll ? null : next })
    }
  }

  const toggleVertical = (vertical: string) => {
    const currentVerticals = current.allowedVerticals || null
    if (currentVerticals === null) {
      const next = ALL_ADMIN_VERTICALS.filter((v) => v !== vertical)
      onChange({ ...current, allowedVerticals: next })
    } else if (currentVerticals.includes(vertical)) {
      const next = currentVerticals.filter((v) => v !== vertical)
      onChange({ ...current, allowedVerticals: next.length === 0 ? null : next })
    } else {
      const next = [...currentVerticals, vertical]
      const isAll = ALL_ADMIN_VERTICALS.every((v) => next.includes(v))
      onChange({ ...current, allowedVerticals: isAll ? null : next })
    }
  }

  const handleIpsChange = (text: string) => {
    const ips = text.split("\n").map((s) => s.trim()).filter(Boolean)
    onChange({ ...current, ipAllowlist: ips })
  }

  const isSectionSelected = (section: string): boolean => {
    if (current.allowedSections === null) return true // null = all
    return current.allowedSections.includes(section)
  }

  const isVerticalSelected = (vertical: string): boolean => {
    if (current.allowedVerticals === null) return true
    return current.allowedVerticals.includes(vertical)
  }

  return (
    <div className="border rounded-md p-3 space-y-3 bg-muted/30">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        onClick={() => setExpanded(!expanded)}
        className="w-full justify-between p-0 h-auto"
      >
        <span className="flex items-center gap-2 text-sm font-medium">
          <Shield className="w-4 h-4" />
          Advanced scope
          {roleName && <span className="text-xs text-muted-foreground">(role: {roleName})</span>}
        </span>
        {expanded ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
      </Button>

      {expanded && (
        <div className="space-y-4 pt-2 border-t">
          {/* Sections */}
          <div>
            <Label className="text-xs font-medium">
              Allowed sections
              <span className="text-muted-foreground ml-1 font-normal">
                ({current.allowedSections === null ? "all 23" : `${current.allowedSections.length} selected`})
              </span>
            </Label>
            <div className="mt-2 flex flex-wrap gap-1">
              {ALL_ADMIN_SECTIONS.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => toggleSection(s)}
                  className={cn(
                    "px-2 py-1 rounded-md text-xs border transition-colors",
                    isSectionSelected(s)
                      ? "bg-primary text-primary-foreground border-primary"
                      : "bg-background border-border text-muted-foreground hover:bg-muted"
                  )}
                >
                  {s}
                </button>
              ))}
            </div>
            <p className="text-[10px] text-muted-foreground mt-1">
              Click a section to toggle. Empty = all sections. Selecting all = all sections.
            </p>
          </div>

          {/* Verticals */}
          <div>
            <Label className="text-xs font-medium">
              Allowed verticals
              <span className="text-muted-foreground ml-1 font-normal">
                ({current.allowedVerticals === null ? "all" : `${current.allowedVerticals.length} selected`})
              </span>
            </Label>
            <div className="mt-2 flex flex-wrap gap-1">
              {ALL_ADMIN_VERTICALS.map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => toggleVertical(v)}
                  className={cn(
                    "px-2 py-1 rounded-md text-xs border transition-colors capitalize",
                    isVerticalSelected(v)
                      ? "bg-primary text-primary-foreground border-primary"
                      : "bg-background border-border text-muted-foreground hover:bg-muted"
                  )}
                >
                  {v.replace("_", " ")}
                </button>
              ))}
            </div>
          </div>

          {/* Mask PII */}
          <div className="flex items-center justify-between">
            <div>
              <Label className="text-sm font-medium">Mask PII</Label>
              <p className="text-xs text-muted-foreground">Mask customer phone numbers + emails in the admin panel</p>
            </div>
            <Switch
              checked={!!current.maskedPII}
              onCheckedChange={(checked) => onChange({ ...current, maskedPII: checked })}
            />
          </div>

          {/* IP allowlist */}
          <div>
            <Label className="text-xs font-medium">IP allowlist</Label>
            <Textarea
              placeholder={"One IP/CIDR per line (e.g. 192.168.1.1 or 10.0.0.0/8). Empty = no restriction."}
              value={(current.ipAllowlist || []).join("\n")}
              onChange={(e) => handleIpsChange(e.target.value)}
              className="mt-1 font-mono text-xs"
              rows={3}
            />
            <p className="text-[10px] text-muted-foreground mt-1">
              {current.ipAllowlist?.length || 0} IP{current.ipAllowlist?.length === 1 ? "" : "s"} on allowlist
            </p>
          </div>

          {/* Reset to defaults */}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => onChange(null)}
            className="text-xs"
          >
            Reset to no restrictions
          </Button>
        </div>
      )}

      {!expanded && (
        <div className="text-xs text-muted-foreground">
          {current.allowedSections === null && current.allowedVerticals === null && !current.maskedPII && (current.ipAllowlist?.length || 0) === 0
            ? "No restrictions (default for role)"
            : <Badge variant="outline" className="text-[10px]">Custom scope set — expand to view</Badge>}
        </div>
      )}
    </div>
  )
}
