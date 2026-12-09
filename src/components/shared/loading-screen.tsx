"use client"

import { Sparkles } from "lucide-react"

export function LoadingScreen() {
  return (
    <div className="min-h-screen flex flex-col items-center justify-center gap-4 bg-background">
      <div className="relative flex items-center justify-center w-14 h-14 rounded-2xl bg-brand text-brand-foreground animate-pulse-dot">
        <Sparkles className="w-7 h-7" />
      </div>
      <div className="text-sm text-muted-foreground">Loading MindStack AI…</div>
    </div>
  )
}
