// ════════════════════════════════════════════════════════════════════════════
// PHASE 11 — TERMS OF SERVICE (DRAFT for the founder's legal team)
// ════════════════════════════════════════════════════════════════════════════
//
// A public page at /terms with the Terms of Service draft. This is NOT legal
// advice — it's a draft for the founder's legal team to review before the
// product goes live.
//
// Three core sections (matching the Phase 10 + Phase 11 launch-closure
// decisions):
//   1. WhatsApp QR-based connection — terms of use (ban risk disclosure)
//   2. Data protection — DPDP rights, the /customer-data-request form,
//      retention policy (24 months default), self-learning opt-out
//   3. WhatsApp Business API — official API, ToS-compliant, per-
//      conversation pricing, recommended for larger businesses
//
// Style: brand green/emerald palette (no indigo/blue). Mobile-first.
// Static content — no client-side interactivity needed. Plain server
// component, no "use client" directive.

import type { Metadata } from "next"
import Link from "next/link"
import {
  Shield, AlertTriangle, MessageCircle, Building2, Lock, Database,
  FileText, Sparkles,
} from "lucide-react"
import {
  Card, CardContent, CardHeader, CardTitle, CardDescription,
} from "@/components/ui/card"
import { Alert, AlertTitle, AlertDescription } from "@/components/ui/alert"

export const metadata: Metadata = {
  title: "Terms of Service (Draft) — MindStack AI",
  description:
    "Draft Terms of Service for MindStack AI. Covers the WhatsApp QR-based connection, the WhatsApp Business API, DPDP data protection rights, retention policy, and self-learning opt-out. Draft for legal review — not legal advice.",
}

export default function TermsPage() {
  return (
    <div className="min-h-screen bg-gradient-to-b from-emerald-50/40 via-background to-background dark:from-emerald-950/20 flex flex-col">
      {/* Top bar — minimal branding */}
      <header className="border-b border-emerald-100 dark:border-emerald-900/40 bg-background/80 backdrop-blur-md">
        <div className="max-w-3xl mx-auto px-4 py-4 flex items-center justify-between">
          <Link
            href="/"
            className="flex items-center gap-2 text-brand hover:opacity-80"
            aria-label="Go to MindStack AI home"
          >
            <Shield className="w-5 h-5" />
            <span className="font-semibold text-sm">MindStack AI</span>
          </Link>
          <Link
            href="/customer-data-request"
            className="text-xs text-muted-foreground hover:text-foreground underline underline-offset-2"
          >
            Submit a data request
          </Link>
        </div>
      </header>

      <main className="max-w-3xl w-full mx-auto px-4 py-8 md:py-12 flex-1 space-y-6">
        {/* Page title */}
        <div className="space-y-2">
          <h1 className="text-2xl md:text-3xl font-semibold flex items-center gap-2">
            <FileText className="w-6 h-6 text-brand" />
            Terms of Service
          </h1>
          <p className="text-sm text-muted-foreground">
            Draft v0.1 — last updated {new Date().toLocaleDateString("en-IN", { year: "numeric", month: "long", day: "numeric" })}.
          </p>
        </div>

        {/* DRAFT disclaimer — must be unmissable at the top */}
        <Alert className="border-amber-300 bg-amber-50/70 dark:bg-amber-950/30 dark:border-amber-800/60">
          <AlertTriangle className="w-4 h-4 text-amber-700 dark:text-amber-300" />
          <AlertTitle className="text-amber-900 dark:text-amber-100">
            DRAFT — not legal advice
          </AlertTitle>
          <AlertDescription className="text-amber-900/80 dark:text-amber-100/80 text-sm">
            This document is a working draft prepared by the MindStack AI product team to
            seed the legal review process. It is <strong>not</strong> legal advice and{" "}
            <strong>must not</strong> be shown to customers in its current form. The
            founder&apos;s legal team must review + rewrite every section before this
            document is published as a binding Terms of Service. The drafts below reflect
            the product&apos;s actual capabilities + the honest disclosures we believe the
            legal team will need to formalize.
          </AlertDescription>
        </Alert>

        {/* Quick navigation */}
        <Card className="border-emerald-100 dark:border-emerald-900/40 bg-emerald-50/30 dark:bg-emerald-950/10">
          <CardContent className="p-4 text-sm">
            <div className="text-xs uppercase tracking-wide text-muted-foreground mb-2">
              Contents
            </div>
            <ol className="space-y-1.5 list-decimal list-inside text-foreground">
              <li>
                <a href="#whatsapp-qr" className="text-brand hover:opacity-80 underline underline-offset-2">
                  WhatsApp QR-based connection — terms of use
                </a>
              </li>
              <li>
                <a href="#data-protection" className="text-brand hover:opacity-80 underline underline-offset-2">
                  Data protection — your rights under the DPDP Act 2023
                </a>
              </li>
              <li>
                <a href="#whatsapp-business-api" className="text-brand hover:opacity-80 underline underline-offset-2">
                  WhatsApp Business API — official integration terms
                </a>
              </li>
            </ol>
          </CardContent>
        </Card>

        {/* ─── Section 1: WhatsApp QR-based connection ─────────────────────── */}
        <Card id="whatsapp-qr" className="border-emerald-100 dark:border-emerald-900/40 scroll-mt-4">
          <CardHeader className="pb-3">
            <CardTitle className="text-lg flex items-center gap-2">
              <MessageCircle className="w-5 h-5 text-brand" />
              1. WhatsApp QR-based connection — terms of use
            </CardTitle>
            <CardDescription>
              The fast, free way to connect your WhatsApp Business number to MindStack AI.
            </CardDescription>
          </CardHeader>
          <CardContent className="max-w-none space-y-3 text-foreground/90 text-sm leading-relaxed">
            <p>
              The QR-based WhatsApp connection (the &quot;QR Path&quot;) lets you link your
              WhatsApp Business number to MindStack AI by scanning a QR code with your phone,
              similar to WhatsApp Web. It is fast, free, and requires no Meta Business
              verification.
            </p>
            <p className="font-medium text-amber-800 dark:text-amber-200">
              Important — unofficial automation:
            </p>
            <p>
              The QR Path uses an unofficial WhatsApp Web automation. It is not reviewed,
              approved, or endorsed by Meta. Meta may restrict, suspend, or ban numbers that
              use unofficial automations, especially when those numbers send a high volume of
              messages in a short window.
            </p>
            <p>
              MindStack AI includes built-in safe-send guardrails (Phase 7) — a per-channel
              hourly rate cap, a per-broadcast recipient cap, a minimum inter-message delay,
              and a race-condition-safe atomic check-and-increment that prevents concurrent
              sends from exceeding the cap. These guardrails reduce the likelihood of
              triggering Meta&apos;s anti-spam heuristics.
            </p>
            <p className="font-medium text-amber-800 dark:text-amber-200">
              Ban risk allocation:
            </p>
            <p>
              The ban risk sits with the connected WhatsApp number — i.e.{" "}
              <strong>your business number</strong>, not MindStack AI. If Meta restricts your
              number, your customers will not be able to reach you via WhatsApp until the
              restriction is lifted (which may require appealing to Meta). MindStack AI is
              not liable for restrictions imposed by Meta on numbers connected via the QR Path.
            </p>
            <p>
              By using the QR Path, you acknowledge that:
            </p>
            <ul className="list-disc list-inside space-y-1 ml-2">
              <li>
                The QR Path is unofficial and not approved by Meta.
              </li>
              <li>
                The safe-send guardrails mitigate but do <strong>not</strong> eliminate the
                risk of Meta restricting your number.
              </li>
              <li>
                You are responsible for monitoring your sending volume + responding to any
                Meta restrictions on your number.
              </li>
              <li>
                If your business grows past the QR Path&apos;s safe envelope, you should
                upgrade to the official WhatsApp Business API (see Section 3).
              </li>
            </ul>
            <p className="text-xs text-muted-foreground pt-2 border-t mt-3">
              Drafting note for legal: the &quot;ban risk allocation&quot; clause above is the
              key disclosure. The legal team should validate that this allocation is
              enforceable under Indian contract law + consumer protection law. Consider
              whether a more consumer-friendly version (e.g. capping MindStack AI&apos;s
              liability while still warning the customer) is appropriate.
            </p>
          </CardContent>
        </Card>

        {/* ─── Section 2: Data protection ─────────────────────────────────── */}
        <Card id="data-protection" className="border-emerald-100 dark:border-emerald-900/40 scroll-mt-4">
          <CardHeader className="pb-3">
            <CardTitle className="text-lg flex items-center gap-2">
              <Lock className="w-5 h-5 text-brand" />
              2. Data protection — your rights under the DPDP Act 2023
            </CardTitle>
            <CardDescription>
              How we handle your data + the rights you have under India&apos;s DPDP Act.
            </CardDescription>
          </CardHeader>
          <CardContent className="max-w-none space-y-3 text-foreground/90 text-sm leading-relaxed">
            <p>
              India&apos;s Digital Personal Data Protection Act 2023 (the &quot;DPDP Act&quot;)
              gives you the right to access your personal data held by a business (the right
              to access) and to delete it (the right to be forgotten). This section explains
              how MindStack AI + the businesses using MindStack AI handle your data.
            </p>

            <p className="font-medium text-emerald-800 dark:text-emerald-200 flex items-center gap-2">
              <Database className="w-4 h-4" /> Data fiduciary vs data processor
            </p>
            <p>
              Under the DPDP Act, the business you interacted with (the &quot;Business&quot;)
              is the <strong>data fiduciary</strong> — the entity legally responsible for
              deciding how your data is collected, used, and stored. MindStack AI is the{" "}
              <strong>data processor</strong> — we provide the software the Business uses to
              manage your data. The Business directs how your data is used; MindStack AI
              processes it on the Business&apos;s behalf.
            </p>

            <p className="font-medium text-emerald-800 dark:text-emerald-200 flex items-center gap-2">
              <FileText className="w-4 h-4" /> Your right to access + delete
            </p>
            <p>
              You can submit a data access or deletion request via our public form at{" "}
              <Link
                href="/customer-data-request"
                className="text-brand underline underline-offset-2 hover:opacity-80"
              >
                /customer-data-request
              </Link>
              . Provide the phone number or email the Business has on file for you + choose
              whether you want a copy of your data or permanent deletion.
            </p>
            <p>
              The Business must respond to your request within{" "}
              <strong>30 days</strong> under the DPDP Act. If the Business cannot verify your
              identity, they may reject the request with a reason.
            </p>
            <p>
              We do not confirm or deny whether we hold data for the identifier you submit.
              This protects your privacy in case someone else submits a request on your
              behalf without your consent.
            </p>

            <p className="font-medium text-emerald-800 dark:text-emerald-200 flex items-center gap-2">
              <Database className="w-4 h-4" /> Retention policy
            </p>
            <p>
              By default, MindStack AI retains conversation history for{" "}
              <strong>24 months</strong> from the last message in a conversation. After 24
              months, conversations are permanently deleted by an automated weekly retention
              sweep. The Business owner can also trigger a manual sweep from the admin
              console.
            </p>
            <p>
              If you submit a deletion request before the 24-month retention window expires,
              the Business must fulfill it within 30 days — the retention policy does not
              override your right to be forgotten.
            </p>

            <p className="font-medium text-emerald-800 dark:text-emerald-200 flex items-center gap-2">
              <Sparkles className="w-4 h-4" /> Self-learning opt-out
            </p>
            <p>
              MindStack AI may use anonymized conversation data to improve the chatbot&apos;s
              responses (the &quot;self-learning&quot; feature). The Business owner can
              approve or reject each proposed self-learning Q&A pair before it&apos;s added
              to the knowledge base. As a customer, you can opt out of self-learning at any
              time by submitting a request via{" "}
              <Link
                href="/customer-data-request"
                className="text-brand underline underline-offset-2 hover:opacity-80"
              >
                /customer-data-request
              </Link>{" "}
              (use the &quot;delete&quot; request type + mention &quot;self-learning
              opt-out&quot; in your reason, or contact the Business directly).
            </p>
            <p className="text-xs text-muted-foreground pt-2 border-t mt-3">
              Drafting note for legal: the 24-month retention default is a product-team
              recommendation, not a legal requirement. The legal team should validate this
              against the DPDP Act&apos;s purpose-limitation + storage-limitation principles.
              Consider whether the retention period should be shorter for sensitive
              industries (e.g. medical, financial) — the DPDP Act treats some data categories
              as &quot;sensitive&quot; with stricter rules.
            </p>
          </CardContent>
        </Card>

        {/* ─── Section 3: WhatsApp Business API ───────────────────────────── */}
        <Card id="whatsapp-business-api" className="border-emerald-100 dark:border-emerald-900/40 scroll-mt-4">
          <CardHeader className="pb-3">
            <CardTitle className="text-lg flex items-center gap-2">
              <Building2 className="w-5 h-5 text-brand" />
              3. WhatsApp Business API — official integration terms
            </CardTitle>
            <CardDescription>
              The official Meta Cloud API — for larger businesses that need ToS-compliant
              messaging.
            </CardDescription>
          </CardHeader>
          <CardContent className="max-w-none space-y-3 text-foreground/90 text-sm leading-relaxed">
            <p>
              The WhatsApp Business API (the &quot;Business API&quot;) is the official way to
              send + receive WhatsApp messages via Meta&apos;s Cloud API. Unlike the QR Path,
              the Business API is reviewed + approved by Meta + carries no ban risk from
              Meta when used within Meta&apos;s published policies.
            </p>
            <p className="font-medium text-emerald-800 dark:text-emerald-200">
              Pricing — per conversation:
            </p>
            <p>
              The Business API charges per <strong>conversation</strong>, where a
              conversation is a 24-hour session window initiated by either the business or
              the customer. Pricing varies by conversation category (utility, authentication,
              marketing) and by country. MindStack AI does not set these prices — they are
              set by Meta + passed through to the Business.
            </p>
            <p>
              The Business is responsible for all Meta charges incurred through their
              Business API connection. MindStack AI bills the Business separately for the
              MindStack AI subscription + add-on capacity (e.g. extra AI usage, broadcast
              messages, team seats) — these charges are independent of the Meta per-
              conversation pricing.
            </p>
            <p className="font-medium text-emerald-800 dark:text-emerald-200">
              Credentials + security:
            </p>
            <p>
              To connect the Business API, the Business provides MindStack AI with their
              WhatsApp Business Account ID (WABA ID), Phone Number ID, and a long-lived
              system-user access token from Meta Business Manager. MindStack AI stores
              these credentials on the per-channel row + uses them only for outbound
              sends via the official Meta Cloud API. MindStack AI does not share these
              credentials with any third party.
            </p>
            <p className="font-medium text-emerald-800 dark:text-emerald-200">
              Upgrade from QR Path:
            </p>
            <p>
              A Business that initially connects via the QR Path can upgrade to the
              Business API on the same WhatsApp number. The upgrade disconnects the QR-based
              channel + creates a new Business API channel. Conversation history is
              preserved — old conversations stay linked to the old channel id + remain
              visible in the MindStack AI inbox; new conversations use the new channel id.
            </p>
            <p>
              We recommend the Business API for businesses that:
            </p>
            <ul className="list-disc list-inside space-y-1 ml-2">
              <li>Send more than 1,000 messages per day on average.</li>
              <li>Need the guarantees of an officially-approved integration.</li>
              <li>Are willing to pay Meta&apos;s per-conversation pricing in exchange for zero ban risk.</li>
              <li>Have a Meta Business Manager account + a verified business number.</li>
            </ul>
            <p className="text-xs text-muted-foreground pt-2 border-t mt-3">
              Drafting note for legal: the &quot;passed-through&quot; Meta charges clause +
              the &quot;we recommend&quot; framing should be reviewed. The legal team should
              also confirm that the credential storage + use disclosure is consistent with
              Meta&apos;s own developer terms (particularly around token rotation + storage
              encryption).
            </p>
          </CardContent>
        </Card>

        {/* Closing — feedback + contact */}
        <Card className="border-emerald-100 dark:border-emerald-900/40">
          <CardContent className="p-4 sm:p-6 text-sm space-y-2">
            <div className="text-xs uppercase tracking-wide text-muted-foreground">
              Feedback on this draft
            </div>
            <p className="text-foreground/90">
              This is a draft for legal review — the product team welcomes feedback from the
              founder + their legal counsel. Each section above ends with a
              &quot;drafting note&quot; that flags open questions for the legal team. After
              review, the final Terms of Service should replace this draft at the same URL.
            </p>
            <p className="text-xs text-muted-foreground pt-2 border-t">
              Last updated {new Date().toLocaleDateString("en-IN", { year: "numeric", month: "long", day: "numeric" })} ·
              MindStack AI · Draft v0.1
            </p>
          </CardContent>
        </Card>
      </main>

      <footer className="border-t border-emerald-100 dark:border-emerald-900/40 mt-auto">
        <div className="max-w-3xl mx-auto px-4 py-4 text-center text-[11px] text-muted-foreground">
          MindStack AI ·{" "}
          <Link href="/terms" className="text-brand underline underline-offset-2 hover:opacity-80">
            Terms
          </Link>{" "}
          ·{" "}
          <Link
            href="/customer-data-request"
            className="text-brand underline underline-offset-2 hover:opacity-80"
          >
            Data request
          </Link>
        </div>
      </footer>
    </div>
  )
}
