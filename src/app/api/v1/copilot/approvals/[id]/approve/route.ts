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

    // Atomically claim the pending approval to guarantee idempotency
    const decidedAt = new Date()
    const claim = await db.copilotPendingApproval.updateMany({
      where: { id, tenantId: ctx.tenant.id, status: "pending" },
      data: {
        status: "approved",
        decidedBy: ctx.user.id,
        decidedAt,
      },
    })
    if (claim.count === 0) {
      return errorResponse("Approval already processed", 422)
    }

    const updated = await db.copilotPendingApproval.findUnique({ where: { id } })
    if (!updated) return errorResponse("Approval not found", 404)

    // Parse the approved plan
    const proposal = updated.proposal ? JSON.parse(updated.proposal) : null
    if (!proposal?.plan || !Array.isArray(proposal.plan) || proposal.plan.length === 0) {
      const { publishCopilotEvent } = await import("@/lib/copilot/copilot-realtime-client")
      void publishCopilotEvent(ctx.tenant.id, "copilot:approval:resolved", {
        approvalId: updated.id,
        status: "approved",
        sessionId: updated.sessionId,
      })
      return json({
        approval: { id: updated.id, status: updated.status, decidedAt: updated.decidedAt },
        message: "Plan approved, but no executable steps were found.",
      })
    }

    // ─── Resume the loop: execute the approved plan (S5-S6) ──────────────
    const { executeCopilotTool } = await import("@/lib/copilot/tool-executor")
    const { getTool } = await import("@/lib/copilot/tool-catalogue")
    const { evaluateSuccessCheck } = await import("@/lib/copilot/reflector")
    const { LoopGuard } = await import("@/lib/copilot/loop-guard")
    const { extractDurableFacts, updateTenantSkillMemory } = await import("@/lib/copilot/context-builder")
    const { appendMessage } = await import("@/lib/ai-copilot-service")
    const { publishCopilotEvent } = await import("@/lib/copilot/copilot-realtime-client")

    const userRole = (ctx.user as any)?.role || "owner"
    const execCtx = {
      tenantId: ctx.tenant.id,
      userId: ctx.user.id,
      sessionId: approval.sessionId,
      userRole,
    }

    const guard = new LoopGuard()
    const stepsExecuted: any[] = []
    let allSucceeded = true
    let lastResult: any = null

    for (let i = 0; i < proposal.plan.length; i++) {
      const step = proposal.plan[i]
      const guardResult = guard.check({
        plan: proposal.plan,
        toolSlug: step.toolSlug,
        toolArgs: step.args || {},
      })
      if (guardResult.kind === "LoopBounded") {
        stepsExecuted.push({
          stepIndex: i,
          toolSlug: step.toolSlug,
          args: step.args,
          result: { success: false, data: null, error: guardResult.message },
          durationMs: 0,
          isStub: false,
        })
        allSucceeded = false
        break
      }

      const started = Date.now()
      try {
        const tool = await getTool(step.toolSlug, ctx.tenant.id)
        const result = await executeCopilotTool(
          step.toolSlug,
          step.args || {},
          execCtx,
          { skipRbac: false, skipValidation: false, sessionId: approval.sessionId, iteration: i + 1 }
        )
        const verification = result.success
          ? evaluateSuccessCheck(result, tool?.successCheck)
          : { passed: false, reason: result.error }
        const finalStepResult = verification.passed
          ? result
          : { ...result, success: false, error: verification.reason || result.error }

        stepsExecuted.push({
          stepIndex: i,
          toolSlug: step.toolSlug,
          args: step.args,
          result: finalStepResult,
          durationMs: Date.now() - started,
          isStub: false,
        })
        if (!finalStepResult.success) {
          allSucceeded = false
        } else {
          guard.recordProgress()
          const extracted = extractDurableFacts(step.toolSlug, finalStepResult)
          if (extracted) {
            await updateTenantSkillMemory(ctx.tenant.id, extracted.skillSlug, extracted.facts, extracted.meta)
          }
        }
        lastResult = finalStepResult
      } catch (err: any) {
        stepsExecuted.push({
          stepIndex: i,
          toolSlug: step.toolSlug,
          args: step.args,
          result: { success: false, data: null, error: err?.message || "Execution failed" },
          durationMs: Date.now() - started,
          isStub: false,
        })
        allSucceeded = false
      }
    }

    void publishCopilotEvent(ctx.tenant.id, "copilot:approval:resolved", {
      approvalId: updated.id,
      status: "approved",
      sessionId: updated.sessionId,
      allSucceeded,
    })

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
