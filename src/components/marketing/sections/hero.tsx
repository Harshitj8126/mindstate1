"use client"

import { Sparkles, ArrowRight, Play } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useAppStore } from "@/lib/store"

export function Hero({ onCTA }: { onCTA: () => void }) {
  const { setDemoOpen } = useAppStore()
  return (
    <section className="relative overflow-hidden">
      <div className="absolute inset-0 bg-gradient-to-b from-secondary/40 via-background to-background pointer-events-none" />
      <div className="relative max-w-7xl mx-auto px-4 sm:px-6 pt-16 md:pt-24 pb-16 md:pb-20">
        <div className="grid md:grid-cols-2 gap-12 items-center">
          <div className="text-center md:text-left">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-brand/10 text-brand text-xs font-medium mb-6 animate-fade-in-up">
              <Sparkles className="w-3 h-3" />
              Trusted by Indian MSMEs · 15-minute setup · Hindi + English
            </div>
            <h1 className="text-4xl sm:text-5xl lg:text-6xl font-bold tracking-tight mb-5 animate-fade-in-up">
              Give Your Business Its Own AI — <span className="text-brand">In 15 Minutes</span>
            </h1>
            <p className="text-lg md:text-xl text-muted-foreground mb-8 max-w-xl mx-auto md:mx-0 animate-fade-in-up">
              Powered by your documents. Speaks Hindi + English. Works on WhatsApp. A white-label AI chatbot that knows your products, your prices, and your stock — and updates itself as your business changes.
            </p>
            <div className="flex flex-col sm:flex-row gap-3 justify-center md:justify-start animate-fade-in-up">
              <Button size="lg" className="bg-brand hover:bg-brand/90 text-brand-foreground text-base h-12 px-6" onClick={onCTA}>
                Start 14-Day Free Trial <ArrowRight className="w-4 h-4 ml-2" />
              </Button>
              <Button size="lg" variant="outline" className="text-base h-12 px-6" onClick={() => setDemoOpen(true)}>
                <Play className="w-4 h-4 mr-2" /> Try Live Demo
              </Button>
            </div>
            <div className="mt-6 flex items-center gap-4 justify-center md:justify-start text-xs text-muted-foreground flex-wrap">
              <span className="flex items-center gap-1">✓ No credit card required</span>
              <span className="flex items-center gap-1">✓ No developer needed</span>
              <span className="flex items-center gap-1">✓ Cancel anytime</span>
            </div>
          </div>

          <div className="relative animate-fade-in-up">
            <div className="absolute -inset-4 bg-brand/10 rounded-3xl blur-2xl" />
            <div className="relative bg-white rounded-3xl shadow-2xl border border-border overflow-hidden">
              <div className="bg-brand text-white px-4 py-3 flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-white/20 flex items-center justify-center font-bold text-sm">B</div>
                <div className="flex-1 min-w-0">
                  <div className="font-semibold text-sm">Biryani House Bot</div>
                  <div className="text-[11px] text-white/80 flex items-center gap-1">
                    <span className="w-1.5 h-1.5 rounded-full bg-green-300 animate-pulse-dot" /> Online · replies instantly
                  </div>
                </div>
              </div>
              <div className="p-4 space-y-3 bg-gray-50 min-h-[320px]">
                <div className="flex justify-end">
                  <div className="bg-foreground text-background rounded-2xl rounded-tr-sm px-4 py-2 text-sm max-w-[80%]">Aaj kya special hai?</div>
                </div>
                <div className="flex justify-start">
                  <div className="bg-white border rounded-2xl rounded-tl-sm px-4 py-2 text-sm max-w-[85%]">
                    Namaste! Today's special is Hyderabadi Mutton Biryani at ₹280, and Veg Dum Biryani at ₹220. Both served with raita and salan. 🍛
                  </div>
                </div>
                <div className="flex justify-end">
                  <div className="bg-foreground text-background rounded-2xl rounded-tr-sm px-4 py-2 text-sm max-w-[80%]">Mutton biryani available?</div>
                </div>
                <div className="flex justify-start">
                  <div className="bg-white border rounded-2xl rounded-tl-sm px-4 py-2 text-sm max-w-[85%]">
                    Yes, Mutton Biryani is in stock right now ⚡. We're open until 11 PM. Would you like to place a takeaway order?
                  </div>
                </div>
                <div className="flex justify-end">
                  <div className="bg-foreground text-background rounded-2xl rounded-tr-sm px-4 py-2 text-sm max-w-[80%]">Yes, 1 plate</div>
                </div>
                <div className="flex justify-start">
                  <div className="bg-white border rounded-2xl rounded-tl-sm px-4 py-2 text-sm max-w-[85%]">
                    Done! 🎉 Order #1248 confirmed. Ready for pickup in 25 mins at ₹280. Please pay at counter. Thank you!
                  </div>
                </div>
              </div>
              <div className="text-[10px] text-center text-gray-400 py-2 bg-white border-t">⚡ Powered by MindStack AI · Responds in Hindi, English & Hinglish</div>
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}
