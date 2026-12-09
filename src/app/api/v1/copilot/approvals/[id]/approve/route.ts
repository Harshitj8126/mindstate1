import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"

export const runtime = "nodejs"
export const maxDuration = 60  // resuming the loop can take 10-30s (tool execution)

// ─── POST /api/v1/copilot/approvals/[id]/approve ────────────────────────────
// Approve a pending Copilot plan (S4 confirmation step). The user reviewed
// the plan preview and clicked "Approve".
//
// Phase E7 gap-fix: this endpoint now RESUMES the loop — it marks the
// approval as "approved" AND executes the approved plan directly via the
// executor (S5-S6), bypassing the planner (the plan was already approved).
// The result is returned to the frontend so the user sees the execution
// outcome immediately.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    const approval = await db.copilotPendingApproval.findUnique({ where: { id } })
    if (!approval) return errorResponse("Approval not found", 404)
    if (approval.tenantId !== ctx.tenant.id) return errorResponse("Not authorized", 403)
    if (approval.status !== "pending") return errorResponse(`Approval already ${approval.status}`, 422)

    // Mark as approved
    const updated = await db.copilotPendingApproval.update({
      where: { id },
      data: {
        status: "approved",
        decidedBy: ctx.user.id,
        decidedAt: new Date(),
      },
    })

    // Parse the approved plan
    const proposal = updated.proposal ? JSON.parse(updated.proposal) : null
    if (!proposal?.plan || !Array.isArray(proposal.plan) || proposal.plan.length === 0) {
      return json({
        approval: { id: updated.id, status: updated.status, decidedAt: updated.decidedAt },
        message: "Plan approved, but no executable steps were found.",
      })
    }

    // ─── Resume the loop: execute the approved plan (S5-S6) ──────────────
    // We import the executor + the agent-loop's helper to run the steps.
    // We DON'T re-call the planner (the plan was already approved as-is).
    const { executeCopilotTool } = await import("@/lib/copilot/tool-executor")
    const { updateTenantSkillMemory } = await import("@/lib/copilot/context-builder")
    const { appendMessage } = await import("@/lib/ai-copilot-service")

    const userRole = (ctx.user as any)?.role || "owner"
    const execCtx = {
      tenantId: ctx.tenant.id,
      userId: ctx.user.id,
      sessionId: approval.sessionId,
      userRole,
    }

    const stepsExecuted: any[] = []
    let allSucceeded = true
    let lastResult: any = null

    for (let i = 0; i < proposal.plan.length; i++) {
      const step = proposal.plan[i]
      try {
        const result = await executeCopilotTool(
          step.toolSlug,
          step.args || {},
          execCtx,
          { skipRbac: false, skipValidation: false, sessionId: approval.sessionId, iteration: i + 1 }
        )
        stepsExecuted.push({
          stepIndex: i,
          toolSlug: step.toolSlug,
          args: step.args,
          result,
          durationMs: 0,
          isStub: false,
        })
        if (!result.success) allSucceeded = false
        lastResult = result

        // Update skill memory for known durable facts
        if (result.success) {
          if (step.toolSlug === "coaching.create_batch" && (step.args?.name || result.data?.batch?.name)) {
            await updateTenantSkillMemory(ctx.tenant.id, "coaching.create_batch", { lastBatchName: step.args.name || result.data.batch.name })
          } else if (step.toolSlug === "coaching.enroll_student" && (step.args?.name || result.data?.student?.name)) {
            await updateTenantSkillMemory(ctx.tenant.id, "coaching.enroll_student", { lastStudentName: step.args.name || result.data.student.name })
          } else if (step.toolSlug === "asset-promotion.create" && (step.args?.title || result.data?.promotion?.title)) {
            await updateTenantSkillMemory(ctx.tenant.id, "asset-promotion.create", { lastPromotionTitle: step.args.title || result.data.promotion.title })
          }
        }
      } catch (err: any) {
        stepsExecuted.push({
          stepIndex: i,
          toolSlug: step.toolSlug,
          args: step.args,
          result: { success: false, data: null, error: err?.message || "Execution failed" },
          durationMs: 0,
          isStub: false,
        })
        allSucceeded = false
      }
    }

    // Build the response message
    const responseText = buildResumeResponse(proposal.command, stepsExecuted, allSucceeded)

    // Persist the assistant message
    const msg = await appendMessage(approval.sessionId, ctx.tenant.id, "assistant", responseText, {
      intent: "approval_executed",
      plan: proposal.plan,
      actionsTaken: stepsExecuted,
      reasoningTrace: `Resumed from approved plan ${id}. Executed ${stepsExecuted.length} step(s). ${allSucceeded ? "All succeeded." : "Some failed."}`,
    })

    return json({
      approval: {
        id: updated.id,
        status: updated.status,
        decidedAt: updated.decidedAt,
        proposal,
      },
      execution: {
        stepsExecuted: stepsExecuted.length,
        allSucceeded,
        lastResult,
        response: responseText,
        messageId: msg.id,
      },
      message: `Plan approved + executed. ${stepsExecuted.length} step(s) run. ${allSucceeded ? "All succeeded." : "Some failed — see execution details."}`,
    })
  } catch (err: any) {
    return errorResponse(`Failed to approve: ${err?.message || "Unknown error"}`, 500)
  }
}

// Build a human-readable response from the executed steps
function buildResumeResponse(command: string, steps: any[], allSucceeded: boolean): string {
  const lines: string[] = []
  lines.push(`I executed your approved plan for: "${command || "(your request)"}".`)
  lines.push("")
  for (const step of steps) {
    const icon = step.result.success ? "✅" : "❌"
    lines.push(`${icon} ${step.toolSlug}`)
    if (!step.result.success && step.result.error) {
      lines.push(`   Error: ${step.result.error.slice(0, 200)}`)
    } else if (step.result.data) {
      const preview = JSON.stringify(step.result.data).slice(0, 200)
      lines.push(`   Result: ${preview}${JSON.stringify(step.result.data).length > 200 ? "..." : ""}`)
    }
  }
  lines.push("")
  if (allSucceeded) {
    lines.push("All steps completed successfully. 🎉")
  } else {
    lines.push("Some steps failed. Please check the errors above or try again. 🙏")
  }
  return lines.join("\n")
}
