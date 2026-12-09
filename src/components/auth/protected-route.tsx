"use client"

// ════════════════════════════════════════════════════════════════════════════
// PROTECTED ROUTE GUARD — deterministic, race-condition-free
// ════════════════════════════════════════════════════════════════════════════
//
// Usage: <ProtectedRoute><DashboardView /></ProtectedRoute>
//
// Behavior:
//   - If loading → show spinner (auth state being restored)
//   - If !isAuthenticated → redirect to auth screen (show <AuthScreen />)
//   - If needsBusinessSetup → show <BusinessProfileForm />
//   - If isAuthenticated && !needsBusinessSetup → render children (dashboard)

import { useAuth } from "@/lib/auth-context"
import { LoadingScreen } from "@/components/shared/loading-screen"
import { AuthScreen } from "@/components/auth/auth-screen"
import { BusinessProfileForm } from "@/components/auth/business-profile-form"

export function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { loading, isAuthenticated, needsBusinessSetup } = useAuth()

  // Phase 1: Auth state is being restored — show loading, do NOT render anything else
  if (loading) {
    return <LoadingScreen />
  }

  // Phase 2: Not authenticated — show the auth screen (login/signup)
  if (!isAuthenticated) {
    return <AuthScreen />
  }

  // Phase 3: Authenticated but needs business setup — show the profile form
  if (needsBusinessSetup) {
    return <BusinessProfileForm />
  }

  // Phase 4: Fully authenticated — render the dashboard
  return <>{children}</>
}
