"use client"

import dynamic from "next/dynamic"
import { Navbar } from "./navbar"
import { Footer } from "./footer"
// Eagerly import Hero (above the fold) — lazy-load the rest to reduce
// Turbopack compile memory. Each section compiles in its own chunk.
import { Hero } from "./sections/hero"
const SocialProof = dynamic(() => import("./sections/social-proof").then(m => ({ default: m.SocialProof })))
const HowItWorks = dynamic(() => import("./sections/how-it-works").then(m => ({ default: m.HowItWorks })))
const UseCases = dynamic(() => import("./sections/use-cases").then(m => ({ default: m.UseCases })))
const PricingSection = dynamic(() => import("./sections/pricing-section").then(m => ({ default: m.PricingSection })))
const FAQ = dynamic(() => import("./sections/faq").then(m => ({ default: m.FAQ })))
const FinalCTA = dynamic(() => import("./sections/final-cta").then(m => ({ default: m.FinalCTA })))
const ProductOverview = dynamic(() => import("./sections/product-overview").then(m => ({ default: m.ProductOverview })))
const Integrations = dynamic(() => import("./sections/integrations").then(m => ({ default: m.Integrations })))
const DemoSection = dynamic(() => import("./sections/demo-section").then(m => ({ default: m.DemoSection })))
const Testimonials = dynamic(() => import("./sections/testimonials").then(m => ({ default: m.Testimonials })))
import { useAppStore } from "@/lib/store"
import type { MarketingSection } from "@/lib/store"
import { useEffect } from "react"

export function MarketingSite() {
  const { marketingSection, setMarketingSection, goAuth, setSelectedPlan } = useAppStore()

  // Scroll to section when marketingSection changes (non-home)
  useEffect(() => {
    if (marketingSection === "home") {
      window.scrollTo({ top: 0, behavior: "smooth" })
      return
    }
    if (marketingSection === "pricing") {
      document.getElementById("pricing")?.scrollIntoView({ behavior: "smooth" })
      return
    }
    // use-case detail and product pages render specially below
    if (marketingSection.startsWith("use-case-") || marketingSection.startsWith("product-") || marketingSection === "integrations") {
      window.scrollTo({ top: 0, behavior: "smooth" })
      return
    }
  }, [marketingSection])

  const handleNavSelect = (section: MarketingSection) => {
    setMarketingSection(section)
  }

  const handleStartTrial = (plan?: string) => {
    if (plan) setSelectedPlan(plan)
    goAuth("signup")
  }

  return (
    <div className="min-h-screen flex flex-col bg-background">
      <Navbar onNavSelect={handleNavSelect} onSignUp={() => handleStartTrial()} />

      <main className="flex-1">
        {marketingSection === "home" && (
          <>
            <Hero onCTA={() => handleStartTrial("growth")} />
            <SocialProof />
            <ProductOverview />
            <HowItWorks />
            <DemoSection />
            <UseCases onNavSelect={handleNavSelect} />
            <Integrations />
            <Testimonials />
            <PricingSection onCTA={handleStartTrial} />
            <FAQ />
            <FinalCTA onCTA={() => handleStartTrial("growth")} />
          </>
        )}

        {marketingSection === "pricing" && (
          <PricingSection onCTA={handleStartTrial} fullPage />
        )}

        {marketingSection.startsWith("use-case-") && (
          <UseCaseDetail section={marketingSection} onCTA={handleStartTrial} onBack={() => setMarketingSection("home")} />
        )}

        {marketingSection.startsWith("product-") && (
          <ProductDetail section={marketingSection} onCTA={handleStartTrial} onBack={() => setMarketingSection("home")} />
        )}

        {marketingSection === "integrations" && (
          <IntegrationsPage onCTA={handleStartTrial} onBack={() => setMarketingSection("home")} />
        )}
      </main>

      <Footer onNavSelect={handleNavSelect} />
    </div>
  )
}

// ─── Lazy detail pages (kept inline to avoid extra files) ────────────────────
import { useCaseData, productData } from "./content"
import { ArrowLeft, Check, Sparkles } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"

function UseCaseDetail({ section, onCTA, onBack }: { section: string; onCTA: (plan?: string) => void; onBack: () => void }) {
  const data = useCaseData(section)
  if (!data) return null
  return (
    <div className="max-w-5xl mx-auto px-4 py-12 md:py-20">
      <button onClick={onBack} className="flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground mb-8">
        <ArrowLeft className="w-4 h-4" /> Back to home
      </button>
      <div className="grid md:grid-cols-2 gap-12 items-center mb-16">
        <div>
          <span className="inline-block px-3 py-1 rounded-full text-xs font-medium bg-brand/10 text-brand mb-4">{data.tag}</span>
          <h1 className="text-4xl md:text-5xl font-bold tracking-tight mb-4">{data.title}</h1>
          <p className="text-lg text-muted-foreground mb-6">{data.subtitle}</p>
          <p className="text-base mb-6">{data.description}</p>
          <div className="flex flex-wrap gap-3">
            <Button onClick={() => onCTA(data.plan)} className="bg-brand hover:bg-brand/90 text-brand-foreground">
              <Sparkles className="w-4 h-4 mr-2" /> Start Free Trial
            </Button>
            <Button variant="outline" onClick={onBack}>See other use cases</Button>
          </div>
        </div>
        <Card className="bg-secondary/40">
          <CardHeader>
            <CardTitle className="text-lg">Example conversation</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {data.exampleConversation.map((msg, i) => (
              <div key={i} className={`flex ${msg.role === "customer" ? "justify-end" : "justify-start"}`}>
                <div className={`max-w-[85%] rounded-2xl px-4 py-2 text-sm ${msg.role === "customer" ? "bg-foreground text-background" : "bg-background border"}`}>
                  <div className="text-[10px] opacity-60 mb-0.5">{msg.role === "customer" ? "Customer" : data.exampleBotName}</div>
                  {msg.text}
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
      <div>
        <h2 className="text-2xl font-semibold mb-6">How MindStack helps {data.title.toLowerCase()}</h2>
        <div className="grid md:grid-cols-3 gap-4">
          {data.benefits.map((b, i) => (
            <Card key={i}>
              <CardContent className="pt-6">
                <div className="flex items-start gap-3">
                  <div className="flex items-center justify-center w-8 h-8 rounded-full bg-brand/10 text-brand shrink-0">
                    <Check className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="font-medium mb-1">{b.title}</div>
                    <div className="text-sm text-muted-foreground">{b.desc}</div>
                  </div>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      </div>
    </div>
  )
}

function ProductDetail({ section, onCTA, onBack }: { section: string; onCTA: (plan?: string) => void; onBack: () => void }) {
  const data = productData(section)
  if (!data) return null
  return (
    <div className="max-w-5xl mx-auto px-4 py-12 md:py-20">
      <button onClick={onBack} className="flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground mb-8">
        <ArrowLeft className="w-4 h-4" /> Back to home
      </button>
      <span className="inline-block px-3 py-1 rounded-full text-xs font-medium bg-brand/10 text-brand mb-4">{data.tag}</span>
      <h1 className="text-4xl md:text-5xl font-bold tracking-tight mb-4">{data.title}</h1>
      <p className="text-lg text-muted-foreground mb-8 max-w-3xl">{data.subtitle}</p>
      <div className="prose prose-lg max-w-none mb-12">
        {data.paragraphs.map((p, i) => <p key={i} className="mb-4">{p}</p>)}
      </div>
      <div className="grid md:grid-cols-2 gap-6 mb-12">
        {data.features.map((f, i) => (
          <Card key={i}>
            <CardHeader><CardTitle className="text-lg">{f.title}</CardTitle></CardHeader>
            <CardContent className="text-sm text-muted-foreground">{f.desc}</CardContent>
          </Card>
        ))}
      </div>
      <div className="flex gap-3">
        <Button onClick={() => onCTA(data.plan)} className="bg-brand hover:bg-brand/90 text-brand-foreground">
          <Sparkles className="w-4 h-4 mr-2" /> Start Free Trial
        </Button>
      </div>
    </div>
  )
}

function IntegrationsPage({ onCTA, onBack }: { onCTA: (plan?: string) => void; onBack: () => void }) {
  return (
    <div className="max-w-5xl mx-auto px-4 py-12 md:py-20">
      <button onClick={onBack} className="flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground mb-8">
        <ArrowLeft className="w-4 h-4" /> Back to home
      </button>
      <Integrations fullPage />
    </div>
  )
}
