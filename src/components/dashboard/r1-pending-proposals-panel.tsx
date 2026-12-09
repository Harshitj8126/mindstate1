"use client"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"

export function R1PendingProposalsPanel({ tenantId }: { tenantId: string }) {
  const queryClient = useQueryClient()
  const { data, isLoading } = useQuery({
    queryKey: ["r1-pending-proposals-panel", tenantId],
    queryFn: async () => { const r = await fetch(`/api/v1/admin/r1-receptionist/pending-proposals`); return r.json() },
    refetchInterval: 30000,
  })
  const approveMutation = useMutation({
    mutationFn: async (id: string) => { const r = await fetch(`/api/v1/admin/r1-receptionist/pending-proposals/${id}/approve`, { method: "POST" }); return r.json() },
    onSuccess: () => { toast.success("Approved"); queryClient.invalidateQueries({ queryKey: ["r1-pending-proposals-panel", tenantId] }) },
  })
  const rejectMutation = useMutation({
    mutationFn: async (id: string) => {
      const r = await fetch(`/api/v1/admin/r1-receptionist/pending-proposals/${id}/reject`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reason: "Rejected via dashboard" }),
      })
      return r.json()
    },
    onSuccess: () => { toast.success("Rejected"); queryClient.invalidateQueries({ queryKey: ["r1-pending-proposals-panel", tenantId] }) },
  })
  const proposals = data?.proposals || []
  if (proposals.length === 0 && !isLoading) return null
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center justify-between">
          R1 Pending Proposals
          <Badge variant="secondary">{proposals.length}</Badge>
        </CardTitle>
      </CardHeader>
      <CardContent>
        <div className="space-y-3 max-h-64 overflow-y-auto">
          {proposals.map((p: any) => (
            <div key={p.id} className="border rounded p-2">
              <div className="font-medium text-sm">{p.title}</div>
              <div className="text-xs text-muted-foreground">{p.description}</div>
              <div className="flex gap-1 mt-2">
                <Button size="sm" onClick={() => approveMutation.mutate(p.id)}>Approve</Button>
                <Button size="sm" variant="outline" onClick={() => rejectMutation.mutate(p.id)}>Reject</Button>
              </div>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  )
}
