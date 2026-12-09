"use client"

import { ArrowRight, Sparkles } from "lucide-react"
import { Button } from "@/components/ui/button"

export function FinalCTA({ onCTA }: { onCTA: () => void }) {
  return (
    <section className="py-16 md:py-24 bg-brand text-brand-foreground">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 text-center">
        <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/10 text-xs font-medium mb-6">
          <Sparkles className="w-3 h-3" /> 14-day free trial · No credit card required
        </div>
        <h2 className="text-3xl md:text-5xl font-bold tracking-tight mb-4">
          Give Your Business Its Own AI — Today
        </h2>
        <p className="text-lg md:text-xl text-brand-foreground/80 mb-8 max-w-2xl mx-auto">
          Join India's small businesses using MindStack AI to answer customers 24/7, in Hindi and English, on WhatsApp and their website. Setup takes 15 minutes.
        </p>
        <div className="flex flex-col sm:flex-row gap-3 justify-center">
          <Button size="lg" variant="secondary" className="text-base h-12 px-6" onClick={onCTA}>
            Start Your 14-Day Free Trial <ArrowRight className="w-4 h-4 ml-2" />
          </Button>
        </div>
        <div className="mt-6 flex items-center gap-6 justify-center text-xs text-brand-foreground/70 flex-wrap">
          <span>✓ No developer needed</span>
          <span>✓ Hindi + English + Hinglish</span>
          <span>✓ Works with Tally, Petpooja, Vyapar</span>
          <span>✓ Cancel anytime</span>
        </div>
      </div>
    </section>
  )
}
