"use client"

// ════════════════════════════════════════════════════════════════════════════
// PHASE 11 — PUBLIC CUSTOMER DATA REQUEST FORM (DPDP Act 2023)
// ════════════════════════════════════════════════════════════════════════════
//
// A standalone public page at /customer-data-request where a customer can
// exercise their right to access or right to be forgotten under India's
// Digital Personal Data Protection Act 2023. No auth — anyone can submit.
//
// The form POSTs to /api/v1/customer/data-request (PUBLIC). The backend
// hashes the phone/email identifier + looks up matching Contacts across
// all tenants. For each match, a CustomerDataRequest row is created. The
// business owner is notified in their admin console (Phase 11 "Data
// Requests" sub-tab) + fulfills or rejects the request within 30 days.
//
// If no Contact matches the identifier, the API still returns success
// (the DPDP "don't confirm or deny" pattern) — the customer doesn't learn
// whether their data exists. The form shows the same success message in
// both cases.
//
// MindStack AI is the PROCESSOR — the business is the FIDUCIARY responsible
// for fulfilling the request. The form makes this clear to the customer so
// they understand who they're submitting the request to.
//
// Style: brand green/emerald palette (no indigo/blue). Mobile-first. 44px
// touch targets. No dashboard chrome — this is a standalone page.

import { useState } from "react"
import {
  Shield, FileDown, Trash2, Loader2, CheckCircle2, AlertCircle, Lock,
} from "lucide-react"
import {
  Card, CardContent, CardHeader, CardTitle, CardDescription, CardFooter,
} from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Alert, AlertTitle, AlertDescription } from "@/components/ui/alert"
import { api } from "@/lib/api-client"
import { toast } from "sonner"
import { cn } from "@/lib/utils"

type RequestType = "export" | "delete"
type ContactMode = "phone" | "email"

interface SubmitResponse {
  success: boolean
  status: string
  message: string
}

export default function CustomerDataRequestPage() {
  const [requestType, setRequestType] = useState<RequestType>("export")
  const [contactMode, setContactMode] = useState<ContactMode>("phone")
  const [phone, setPhone] = useState("")
  const [email, setEmail] = useState("")
  const [submitting, setSubmitting] = useState(false)
  const [submitted, setSubmitted] = useState(false)

  const contactValue = contactMode === "phone" ? phone.trim() : email.trim()
  const isValid = contactMode === "phone"
    ? phone.trim().length >= 8
    : /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())

  const submit = async () => {
    if (!isValid) {
      toast.error(
        contactMode === "phone"
          ? "Please enter a valid phone number (at least 8 digits)."
          : "Please enter a valid email address."
      )
      return
    }
    setSubmitting(true)
    try {
      const body: { phone?: string; email?: string; requestType: RequestType } = { requestType }
      if (contactMode === "phone") body.phone = phone.trim()
      else body.email = email.trim()
      await api.post<SubmitResponse>("/api/v1/customer/data-request", body)
      setSubmitted(true)
    } catch (err: any) {
      toast.error(err?.message || "Failed to submit your request. Please try again later.")
    } finally {
      setSubmitting(false)
    }
  }

  const resetForm = () => {
    setSubmitted(false)
    setPhone("")
    setEmail("")
    setRequestType("export")
    setContactMode("phone")
  }

  return (
    <div className="min-h-screen bg-gradient-to-b from-emerald-50/40 via-background to-background dark:from-emerald-950/20 flex flex-col">
      {/* Top bar — minimal branding */}
      <header className="border-b border-emerald-100 dark:border-emerald-900/40 bg-background/80 backdrop-blur-md">
        <div className="max-w-2xl mx-auto px-4 py-4 flex items-center justify-between">
          <a
            href="/"
            className="flex items-center gap-2 text-brand hover:opacity-80"
            aria-label="Go to MindStack AI home"
          >
            <Shield className="w-5 h-5" />
            <span className="font-semibold text-sm">MindStack AI</span>
          </a>
          <a
            href="/terms"
            className="text-xs text-muted-foreground hover:text-foreground underline underline-offset-2"
          >
            Terms of Service
          </a>
        </div>
      </header>

      <main className="max-w-2xl w-full mx-auto px-4 py-8 md:py-12 flex-1">
        {submitted ? (
          // ─── Success state ──────────────────────────────────────────────
          <Card className="border-emerald-200 dark:border-emerald-800/60">
            <CardContent className="p-6 sm:p-8 text-center space-y-4">
              <div className="flex items-center justify-center w-16 h-16 rounded-full bg-emerald-100 dark:bg-emerald-900/40 mx-auto">
                <CheckCircle2 className="w-8 h-8 text-emerald-700 dark:text-emerald-300" />
              </div>
              <div className="space-y-2">
                <h1 className="text-xl font-semibold text-emerald-900 dark:text-emerald-100">
                  Your request has been submitted
                </h1>
                <p className="text-sm text-muted-foreground max-w-md mx-auto">
                  If we have your data, the business will contact you within{" "}
                  <span className="font-medium text-foreground">30 days</span>{" "}
                  to confirm your identity and fulfill the request.
                </p>
              </div>
              <Alert className="text-left border-emerald-200 bg-emerald-50/60 dark:bg-emerald-950/20 dark:border-emerald-800/40">
                <Lock className="w-4 h-4 text-brand" />
                <AlertTitle className="text-emerald-900 dark:text-emerald-100 text-sm">
                  Privacy note
                </AlertTitle>
                <AlertDescription className="text-emerald-900/80 dark:text-emerald-100/80 text-xs">
                  We don&apos;t confirm or deny whether we hold data for your identifier —
                  this protects your privacy in case someone else submits a request on
                  your behalf without your consent. If you have any questions, contact the
                  business directly.
                </AlertDescription>
              </Alert>
              <Button
                variant="outline"
                onClick={resetForm}
                className="mt-4 border-emerald-200 text-emerald-800 hover:bg-emerald-50 dark:border-emerald-800 dark:text-emerald-200 dark:hover:bg-emerald-950/40 min-h-[44px]"
              >
                Submit another request
              </Button>
            </CardContent>
          </Card>
        ) : (
          // ─── Form state ────────────────────────────────────────────────
          <div className="space-y-6">
            <div className="space-y-2 text-center sm:text-left">
              <h1 className="text-2xl font-semibold flex items-center justify-center sm:justify-start gap-2">
                <Shield className="w-6 h-6 text-brand" />
                Exercise your data rights
              </h1>
              <p className="text-sm text-muted-foreground max-w-xl">
                Under India&apos;s Digital Personal Data Protection Act 2023 (DPDP), you have
                the right to access or delete your personal data held by a business. Use this
                form to submit a request directly to the business.
              </p>
            </div>

            <Card className="border-emerald-100 dark:border-emerald-900/40">
              <CardHeader className="pb-4">
                <CardTitle className="text-base flex items-center gap-2">
                  <FileDown className="w-4 h-4 text-brand" /> Your request
                </CardTitle>
                <CardDescription className="text-xs">
                  Choose your request type + the phone or email the business has on file for you.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-5">
                {/* Request type radio group */}
                <div className="space-y-2">
                  <Label className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                    Request type
                  </Label>
                  <RadioGroup
                    value={requestType}
                    onValueChange={(v) => setRequestType(v as RequestType)}
                    className="grid grid-cols-1 sm:grid-cols-2 gap-3"
                  >
                    <label
                      htmlFor="req-export"
                      className={cn(
                        "flex items-start gap-3 rounded-lg border p-3 cursor-pointer transition-colors min-h-[44px]",
                        requestType === "export"
                          ? "border-emerald-300 bg-emerald-50/60 dark:border-emerald-700 dark:bg-emerald-950/30"
                          : "border-border hover:border-emerald-200 hover:bg-emerald-50/30 dark:hover:border-emerald-800/60"
                      )}
                    >
                      <RadioGroupItem id="req-export" value="export" className="mt-1" />
                      <div className="flex-1 space-y-0.5">
                        <div className="flex items-center gap-2 text-sm font-medium">
                          <FileDown className="w-4 h-4 text-emerald-700 dark:text-emerald-300" />
                          Export my data
                        </div>
                        <div className="text-[11px] text-muted-foreground">
                          Receive a copy of all data the business holds for you.
                        </div>
                      </div>
                    </label>
                    <label
                      htmlFor="req-delete"
                      className={cn(
                        "flex items-start gap-3 rounded-lg border p-3 cursor-pointer transition-colors min-h-[44px]",
                        requestType === "delete"
                          ? "border-red-300 bg-red-50/60 dark:border-red-800/60 dark:bg-red-950/30"
                          : "border-border hover:border-red-200 hover:bg-red-50/30 dark:hover:border-red-800/60"
                      )}
                    >
                      <RadioGroupItem id="req-delete" value="delete" className="mt-1" />
                      <div className="flex-1 space-y-0.5">
                        <div className="flex items-center gap-2 text-sm font-medium">
                          <Trash2 className="w-4 h-4 text-red-700 dark:text-red-300" />
                          Delete my data
                        </div>
                        <div className="text-[11px] text-muted-foreground">
                          Permanently delete all data the business holds for you.
                        </div>
                      </div>
                    </label>
                  </RadioGroup>
                </div>

                {/* Contact mode toggle (phone vs email) */}
                <div className="space-y-2">
                  <Label className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                    How can we identify you?
                  </Label>
                  <div className="inline-flex rounded-lg bg-muted/60 p-1 gap-1">
                    <button
                      type="button"
                      onClick={() => setContactMode("phone")}
                      className={cn(
                        "px-3 py-1.5 text-sm rounded-md transition-colors min-h-[36px]",
                        contactMode === "phone"
                          ? "bg-background text-foreground shadow-sm"
                          : "text-muted-foreground hover:text-foreground"
                      )}
                      aria-pressed={contactMode === "phone"}
                    >
                      Phone
                    </button>
                    <button
                      type="button"
                      onClick={() => setContactMode("email")}
                      className={cn(
                        "px-3 py-1.5 text-sm rounded-md transition-colors min-h-[36px]",
                        contactMode === "email"
                          ? "bg-background text-foreground shadow-sm"
                          : "text-muted-foreground hover:text-foreground"
                      )}
                      aria-pressed={contactMode === "email"}
                    >
                      Email
                    </button>
                  </div>
                  <Input
                    type={contactMode === "phone" ? "tel" : "email"}
                    inputMode={contactMode === "phone" ? "tel" : "email"}
                    value={contactMode === "phone" ? phone : email}
                    onChange={(e) =>
                      contactMode === "phone"
                        ? setPhone(e.target.value)
                        : setEmail(e.target.value)
                    }
                    disabled={submitting}
                    placeholder={contactMode === "phone" ? "+91 98765 43210" : "you@example.com"}
                    className="min-h-[44px]"
                    aria-label={contactMode === "phone" ? "Phone number" : "Email address"}
                  />
                  <div className="text-[11px] text-muted-foreground">
                    Use the phone or email the business has on file for you. If you&apos;re not
                    sure which, try both — submit one request per identifier.
                  </div>
                </div>
              </CardContent>
              <CardFooter className="flex flex-col items-stretch gap-3 pt-0">
                <Button
                  onClick={submit}
                  disabled={submitting || !isValid}
                  className={cn(
                    "w-full min-h-[44px]",
                    requestType === "delete"
                      ? "bg-red-600 hover:bg-red-700 text-white"
                      : "bg-brand hover:bg-brand/90 text-brand-foreground"
                  )}
                >
                  {submitting ? (
                    <>
                      <Loader2 className="w-4 h-4 mr-2 animate-spin" /> Submitting…
                    </>
                  ) : (
                    <>
                      {requestType === "delete" ? (
                        <>
                          <Trash2 className="w-4 h-4 mr-2" /> Submit deletion request
                        </>
                      ) : (
                        <>
                          <FileDown className="w-4 h-4 mr-2" /> Submit export request
                        </>
                      )}
                    </>
                  )}
                </Button>
                {requestType === "delete" && (
                  <div className="text-[11px] text-red-700 dark:text-red-300 text-center flex items-center justify-center gap-1.5">
                    <AlertCircle className="w-3.5 h-3.5" />
                    Deletion is permanent — once the business fulfills the request, your
                    conversation history + any data they hold for you is gone.
                  </div>
                )}
              </CardFooter>
            </Card>

            {/* Privacy notice — MindStack = processor, business = fiduciary */}
            <Alert className="border-emerald-200 bg-emerald-50/50 dark:bg-emerald-950/20 dark:border-emerald-800/40">
              <Shield className="w-4 h-4 text-brand" />
              <AlertTitle className="text-emerald-900 dark:text-emerald-100 text-sm">
                Who is fulfilling your request?
              </AlertTitle>
              <AlertDescription className="text-emerald-900/80 dark:text-emerald-100/80 text-xs space-y-2">
                <div>
                  MindStack AI is the <span className="font-medium">processor</span> — we
                  provide the software that the business uses to manage your data. The
                  business you interacted with is the{" "}
                  <span className="font-medium">fiduciary</span> — they are legally
                  responsible for fulfilling your request under the DPDP Act.
                </div>
                <div>
                  This form submits your request directly to the business. MindStack AI does
                  not review, edit, or veto your request — we forward it to the business
                  owner, who has 30 days to respond under the DPDP Act.
                </div>
              </AlertDescription>
            </Alert>
          </div>
        )}
      </main>

      {/* Footer — minimal, sticks to bottom on short content */}
      <footer className="border-t border-emerald-100 dark:border-emerald-900/40 mt-auto">
        <div className="max-w-2xl mx-auto px-4 py-4 text-center text-[11px] text-muted-foreground">
          MindStack AI · DPDP Act 2023 customer data request form ·{" "}
          <a href="/terms" className="text-brand underline underline-offset-2 hover:opacity-80">
            Terms
          </a>
        </div>
      </footer>
    </div>
  )
}
