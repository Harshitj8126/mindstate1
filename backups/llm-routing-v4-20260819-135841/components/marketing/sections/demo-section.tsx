"use client"

import { useState } from "react"
import { X, Sparkles } from "lucide-react"
import { Button } from "@/components/ui/button"
import { ChatWindow } from "@/components/widget/chat-window"
import { useAppStore } from "@/lib/store"

export function DemoSection() {
  const { demoOpen, setDemoOpen, goAuth } = useAppStore()
  const [inlineOpen, setInlineOpen] = useState(false)

  return (
    <section id="demo" className="py-16 md:py-24">
      <div className="max-w-7xl mx-auto px-4 sm:px-6">
        <div className="grid md:grid-cols-2 gap-12 items-center">
          <div>
            <div className="text-xs font-semibold uppercase tracking-wider text-brand mb-3">Live demo</div>
            <h2 className="text-3xl md:text-4xl font-bold tracking-tight mb-4">
              Try our AI assistant right now
            </h2>
            <p className="text-lg text-muted-foreground mb-6">
              This is a real AI assistant trained on MindStack's own knowledge base. Ask it about pricing, integrations, supported POS systems — it answers in Hindi or English. After 3 questions, you'll see how your own customers will experience it.
            </p>
            <div className="space-y-2 mb-6">
              <div className="text-sm font-medium">Try asking:</div>
              <ul className="text-sm text-muted-foreground space-y-1">
                <li>• "Pricing kya hai?"</li>
                <li>• "Does it work with Tally?"</li>
                <li>• "Hindi me baat kar sakte hain?"</li>
                <li>• "What POS systems are supported?"</li>
              </ul>
            </div>
            <Button size="lg" className="bg-brand hover:bg-brand/90 text-brand-foreground" onClick={() => setInlineOpen(true)}>
              <Sparkles className="w-4 h-4 mr-2" /> Start chatting
            </Button>
          </div>

          <div className="relative">
            {inlineOpen ? (
              <div className="h-[500px]">
                <ChatWindow mode="demo" chatbotId="demo" inline />
              </div>
            ) : (
              <button
                onClick={() => setInlineOpen(true)}
                className="w-full h-[500px] rounded-2xl border-2 border-dashed border-border hover:border-brand/40 hover:bg-brand/5 transition-colors flex flex-col items-center justify-center gap-3 group"
              >
                <div className="flex items-center justify-center w-16 h-16 rounded-full bg-brand text-brand-foreground group-hover:scale-110 transition-transform">
                  <Sparkles className="w-8 h-8" />
                </div>
                <div className="font-medium">Click to launch demo chat</div>
                <div className="text-sm text-muted-foreground">No signup required</div>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Floating demo modal triggered from hero CTA */}
      {demoOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/50" onClick={() => setDemoOpen(false)}>
          <div className="w-full sm:w-auto" onClick={(e) => e.stopPropagation()}>
            <div className="sm:hidden flex justify-end p-2">
              <button onClick={() => setDemoOpen(false)} className="text-white p-2"><X className="w-5 h-5" /></button>
            </div>
            <ChatWindow mode="demo" chatbotId="demo" inline onClose={() => setDemoOpen(false)} className="sm:w-[400px]" />
            <div className="hidden sm:flex justify-center mt-3">
              <Button size="sm" variant="secondary" onClick={() => { setDemoOpen(false); goAuth("signup") }}>
                Build your own AI — Start free trial
              </Button>
            </div>
          </div>
        </div>
      )}
    </section>
  )
}
