"use client"

import { useState } from "react"
import { Sparkles, CheckSquare, Users, Bot } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { AICopilotTab } from "./ai-copilot-tab"
import { ApprovalsTab } from "./approvals-tab"
import { AiEmployeeTab } from "./ai-employee-tab"
import { type MeResponse } from "@/lib/api-client"

interface AiCommandCenterTabProps {
  me: any
  onRefresh: () => void
}

export function AiCommandCenterTab({ me, onRefresh }: AiCommandCenterTabProps) {
  const [activeTab, setActiveTab] = useState("copilot")

  return (
    <div className="space-y-4">
      {/* Top Banner */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 p-4 rounded-xl border bg-card/60 backdrop-blur shadow-sm">
        <div>
          <div className="flex items-center gap-2">
            <Badge variant="outline" className="bg-brand/10 text-brand border-brand/30 font-semibold">
              Tab #1: AI Command Center
            </Badge>
            <Badge variant="secondary" className="text-xs">
              Universal Orchestrator
            </Badge>
          </div>
          <h2 className="text-xl font-bold tracking-tight mt-1">Autonomous AI & Workforce Center</h2>
          <p className="text-xs text-muted-foreground">
            Hinglish voice/text AI copilot, 1-tap pending action approvals, and AI employee staffing.
          </p>
        </div>
      </div>

      <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-4">
        <TabsList className="grid grid-cols-3 w-full md:w-[600px] bg-muted/60 p-1">
          <TabsTrigger value="copilot" className="text-xs flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5" /> AI Copilot
          </TabsTrigger>
          <TabsTrigger value="approvals" className="text-xs flex items-center gap-1.5">
            <CheckSquare className="w-3.5 h-3.5" /> 1-Tap Approvals
          </TabsTrigger>
          <TabsTrigger value="employees" className="text-xs flex items-center gap-1.5">
            <Users className="w-3.5 h-3.5" /> Hire AI Employees
          </TabsTrigger>
        </TabsList>

        <TabsContent value="copilot" className="mt-0">
          <AICopilotTab me={me} onRefresh={onRefresh} />
        </TabsContent>
        <TabsContent value="approvals" className="mt-0">
          <ApprovalsTab me={me} onRefresh={onRefresh} />
        </TabsContent>
        <TabsContent value="employees" className="mt-0">
          <AiEmployeeTab me={me} onRefresh={onRefresh} />
        </TabsContent>
      </Tabs>
    </div>
  )
}
