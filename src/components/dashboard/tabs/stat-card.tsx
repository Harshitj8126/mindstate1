"use client"

import { cn } from "@/lib/utils"
import { Card, CardContent } from "@/components/ui/card"
import { ArrowUp, ArrowDown } from "lucide-react"

interface StatCardProps {
  label: string
  value: string | number
  icon: React.ComponentType<{ className?: string }>
  trend?: { value: number; label?: string }
  className?: string
  accent?: boolean
}

export function StatCard({ label, value, icon: Icon, trend, className, accent }: StatCardProps) {
  return (
    <Card className={cn(accent && "border-brand/30 bg-brand/5", className)}>
      <CardContent className="p-3 sm:p-4">
        <div className="flex items-start justify-between mb-2 gap-2">
          <span className="text-[11px] sm:text-xs text-muted-foreground line-clamp-2 leading-tight">{label}</span>
          <div className={cn("flex items-center justify-center w-7 h-7 sm:w-8 sm:h-8 rounded-lg shrink-0", accent ? "bg-brand text-brand-foreground" : "bg-secondary text-muted-foreground")}>
            <Icon className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
          </div>
        </div>
        <div className="text-xl sm:text-2xl font-bold tracking-tight truncate">{value}</div>
        {trend && (
          <div className={cn("flex items-center gap-1 text-xs mt-1", trend.value >= 0 ? "text-green-600" : "text-red-500")}>
            {trend.value >= 0 ? <ArrowUp className="w-3 h-3" /> : <ArrowDown className="w-3 h-3" />}
            <span>{Math.abs(trend.value)}% {trend.label || "vs yesterday"}</span>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
