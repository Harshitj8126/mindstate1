"use client"

import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { api, ApiError } from "@/lib/api-client"

// ─── Enterprise Data Fetching Hooks ──────────────────────────────────────────
//
// These hooks wrap TanStack Query with our retry-enabled api-client. They
// provide:
//
//   1. Caching: responses are cached for 5 minutes (set in QueryProvider)
//      so re-visits don't re-fetch or re-compile the API route
//   2. Deduplication: if 5 components request the same endpoint, only 1
//      request fires
//   3. Background refetch: stale data shows immediately, refreshed in bg
//   4. Graceful degradation: if the API fails, the hook returns the cached
//      data (if any) instead of throwing — the user sees stale data, not
//      a loading spinner or error screen
//   5. Retry: built-in 2x retry + our api-client's 75s retry window for
//      503/502 (server restarting)
//
// Usage in a tab:
//   const { data, isLoading, error } = useApiQuery("/api/v1/restaurant/dashboard", {
//     enabled: !!me, // only fetch when me is loaded
//   })

// Query hook with caching + graceful degradation
export function useApiQuery<T>(
  path: string,
  options?: {
    enabled?: boolean
    staleTime?: number
    refetchInterval?: number
  },
) {
  return useQuery<T>({
    queryKey: [path],
    queryFn: () => api.get<T>(path),
    enabled: options?.enabled ?? true,
    staleTime: options?.staleTime ?? 5 * 60 * 1000, // 5 min default
    refetchInterval: options?.refetchInterval,
    // Keep previous data while fetching new data — avoids loading flicker
    placeholderData: (prev) => prev,
    // On error, keep the cached data (don't throw to the UI)
    // The error is available in the `error` field if the component needs it
    throwOnError: false,
  })
}

// Mutation hook with optimistic updates
export function useApiMutation<TData, TVariables = unknown>(
  path: string,
  options?: {
    onSuccess?: (data: TData) => void
    onError?: (error: ApiError) => void
    // Optimistic update: the cache key to update + the optimistic value
    optimisticUpdate?: {
      queryKey: string
      updater: (old: any, variables: TVariables) => any
    }
  },
) {
  const queryClient = useQueryClient()

  return useMutation<TData, ApiError, TVariables>({
    mutationFn: (variables: TVariables) => api.post<TData>(path, variables),
    onMutate: async (variables) => {
      // Optimistic update — update the cache immediately so the UI
      // responds instantly, even before the server responds
      if (options?.optimisticUpdate) {
        await queryClient.cancelQueries({ queryKey: [options.optimisticUpdate.queryKey] })
        const oldValue = queryClient.getQueryData([options.optimisticUpdate.queryKey])
        const newValue = options.optimisticUpdate.updater(oldValue, variables)
        queryClient.setQueryData([options.optimisticUpdate.queryKey], newValue)
        return { oldValue }
      }
    },
    onSuccess: (data) => {
      options?.onSuccess?.(data)
    },
    onError: (error, _variables, context) => {
      // Roll back the optimistic update on error
      if (options?.optimisticUpdate && context?.oldValue) {
        queryClient.setQueryData([options.optimisticUpdate.queryKey], context.oldValue)
      }
      options?.onError?.(error)
    },
  })
}

// Invalidate a query (force refetch) — used after mutations
export function useInvalidateQuery() {
  const queryClient = useQueryClient()
  return (path: string) => {
    queryClient.invalidateQueries({ queryKey: [path] })
  }
}
