// src/app/api/v1/admin/auth/2fa/generate/route.ts
// POST — generate a new 2FA secret + QR URL for an unauthenticated invitee
// (during the admin accept-invite flow). No auth required because the user
// hasn't signed up yet. The secret is returned to the client, which then
// submits it with the invite token via /api/v1/admin/team/invite/accept.

import { NextRequest } from "next/server"
import { adminJson } from "@/lib/api-helpers"
import { generateTwoFactorSecret } from "@/lib/admin/auth-service"

export async function POST(req: NextRequest) {
  // The secret is just random bytes + base32 encoding — no DB write, no PII.
  // The invitee will scan the QR with Google Authenticator, then submit the
  // 6-digit code + the secret to the accept endpoint.
  const { secret, qrCodeUrl } = generateTwoFactorSecret()
  return adminJson({ secret, qrCodeUrl })
}
