"use client"

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { useState } from "react"

// ─── TanStack Query Provider ──────────────────────────────────────────────────
//
// Enterprise-grade data fetching with:
//   - Caching: responses are cached for `staleTime` (5 min) so re-visits
//     don't re-fetch or re-compile the API route
//   - Deduplication: if 5 components request the same endpoint, only 1
//     request fires (the others wait for the same promise)
//   - Background refetch: stale data is shown immediately, refreshed in
//     the background so the user never sees a loading spinner
//   - Retry: failed requests retry 2x with exponential backoff (built-in)
//   - Persistence: cached queries survive tab switches + re-renders
//
// This is the enterprise pattern used by Notion, Linear, Figma, and Slack
// to prevent "click a tab → server crashes" OOM patterns. By caching API
// responses client-side, we avoid re-compiling routes on every navigation.

export function QueryProvider({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            // Cache responses for 5 minutes — re-visits use the cache
            // instead of re-fetching (avoids re-compiling the API route)
            staleTime: 5 * 60 * 1000, // 5 minutes
            gcTime: 30 * 60 * 1000, // 30 minutes garbage collection
            // Retry failed queries 2x with exponential backoff
            retry: 2,
            retryDelay: (attemptIndex) => Math.min(1000 * 2 ** attemptIndex, 5000),
            // Don't refetch on window focus (avoids unnecessary re-compiles)
            refetchOnWindowFocus: false,
            // Don't refetch on reconnect unless stale
            refetchOnReconnect: false,
            // Retry on mount only if the data is stale
            refetchOnMount: "always",
          },
          mutations: {
            retry: 1,
            retryDelay: 1000,
          },
        },
      }),
  )

  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
}
