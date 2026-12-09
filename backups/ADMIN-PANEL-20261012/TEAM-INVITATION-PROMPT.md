# ADMIN PANEL + TENANT — TEAM INVITATION + ONBOARDING + ACCESS CONTROL — IMPLEMENTATION PROMPT

> **The most detailed prompt for implementing end-to-end enterprise-grade team invitation, onboarding, authentication, and access control for BOTH (a) the MindStack internal admin panel team (super_admin invites new admin users) AND (b) the tenant workspace team (a business owner invites new team members to their workspace).**
> **This covers: invite creation, validation, magic-link delivery, 2FA setup (admin only), accept-invite UI, role + scope assignment, audit logging, session revocation, and a unified UX with zero gaps.**
> **Save this prompt. When ready to implement, paste it to the assistant.**

---

## MISSION

The team invitation system in MindStack today has the backend wiring in place but the frontend is broken or missing entirely. Two distinct surfaces need fixing:

### (A) Admin Panel Team — `/admin/team`
- The "Invite" button on `/admin/team` is a **generic placeholder** (`<Button>` with no `onClick`). Clicking it does nothing.
- The `team-service.ts` has working `inviteTeamMember()` and `acceptInvite()` functions, and the API routes `POST /api/v1/admin/team` (invite) and `POST /api/v1/admin/team/invite/accept` (accept) are in place — but there is **no admin accept-invite UI page** anywhere. An invited admin receives a token but has no URL to paste it into.
- The existing admin accept-invite flow requires a 2FA secret + token at acceptance time (good for security), but there is no UI flow that walks the invitee through that.
- The "List Team" page only shows active members. There's no UI for: viewing pending invites, revoking pending invites, resending/refreshing an invite link, editing a teammate's role, viewing a teammate's audit history, deactivating, or revoking sessions.

### (B) Tenant Workspace Team — `/team` tab inside the dashboard
- The tenant-side `team-tab.tsx` (706 LOC) is well-built: it lists teammates, shows pending invites, lets the owner invite a new teammate with a custom scope, edit scopes, deactivate/reactivate. **But there is NO frontend handling for the invite-acceptance URL.** The owner copies a magic link like `/?invite=<token>` and shares it, but when the invitee clicks the link, nothing happens — the marketing page renders as if no invite was passed. The backend endpoint `POST /api/v1/team/invite/[token]` exists and works, but no UI calls it.
- The `GET /api/v1/team` endpoint returns `{ teammates, me }` but the frontend expects `{ teammates, invites }`. So `invites` is always `[]` in the UI — the pending invites panel never shows anything even when there are pending invites in the DB. This is a critical bug.
- The tenant team-tab uses a 3-role model (`owner | admin | viewer`) and a 6-field `UserScope` JSON (`allowedChannelIds`, `allowedLabelIds`, `maskPhoneNumbers`, `canSendReplies`, `canManageTeam`, `canUseBulkActions`). The scope editor dialog is already implemented. But the **accept-invite UI is missing entirely** — there's no `/invite` route, no `?invite=<token>` query param handling in `src/app/page.tsx`, and no accept-invite dialog in `auth-view.tsx`.

### Why this is critical
Every tenant onboarding flow eventually requires the owner to add teammates (a salon owner invites their front-desk staff; a clinic owner invites their receptionist; a coaching owner invites their content writer). If the invite button does nothing, the user cannot grow their team — and churn risk skyrockets. The same applies to the admin panel: a super_admin cannot delegate work to support agents, billing agents, or compliance officers without a working invite flow.

The implementation must:
1. **Wire the admin "Invite" button** to open a full invite dialog with email + role + scope + personal note fields, then POST to `/api/v1/admin/team` and display the resulting invite URL for the admin to share.
2. **Create an admin accept-invite page** at `/admin/auth/accept-invite` that takes a `?token=<token>` query param, validates it via a new `GET /api/v1/admin/team/invite/[token]` route, walks the invitee through password setup + 2FA enrollment (QR code + 6-digit verification), then POSTs to `/api/v1/admin/team/invite/accept` to create their AdminUser row and sign them in.
3. **Fix the tenant `GET /api/v1/team` route** to also return `invites: PendingInvite[]` (call `listPendingInvites(tenantId)`).
4. **Add `?invite=<token>` handling** to `src/app/page.tsx` and `src/components/auth/auth-view.tsx`: when the URL has an invite token, the auth-view switches to "accept-invite" mode, calls `GET /api/v1/team/invite/[token]` to show "Invited by <TenantName> as <Role>" + the scope summary, then collects the invitee's name + password and POSTs to `POST /api/v1/team/invite/[token]` to accept + sign them in.
5. **Wire admin pending invites UI** on `/admin/team`: show pending invites with copy-link, resend, revoke buttons (uses existing `POST /api/v1/admin/team` + new `GET /api/v1/admin/team/invites` + `DELETE /api/v1/admin/team/invites/[id]` + `POST /api/v1/admin/team/invites/[id]/resend` routes).
6. **Wire admin teammate management actions**: edit role, edit scope (IP allowlist + section restrictions + PII masking), deactivate, reactivate, revoke sessions. The existing routes `PATCH /api/v1/admin/team/[id]`, `POST /api/v1/admin/team/[id]/deactivate`, `POST /api/v1/admin/team/[id]/revoke-sessions` exist. Need: `POST /api/v1/admin/team/[id]/reactivate` (new), and a UI dialog for editing the admin scope (currently the admin `scope` field uses a different shape than the tenant `UserScope` — see `AdminUser.scope` in schema.prisma — it has `allowedSections`, `allowedVerticals`, `maskedPII`, `ipAllowlist`).
7. **Add audit log entries** for every team action (invite sent, invite accepted, invite revoked, invite resent, role changed, scope changed, member deactivated, member reactivated, sessions revoked). The admin side already has `writeAdminAuditLog`. The tenant side needs to log to `AdminAuditLog` with `targetType: "tenant_team"` via a new helper (since the tenant owner is a `User`, not an `AdminUser`).

---

## CONTEXT — Files to read FIRST (mandatory)

1. **`/home/z/my-project/backups/ADMIN-PANEL-20261012/API-KEY-MANAGEMENT-PROMPT.md`** — Reference for how detailed the implementation prompt should be + the format.
2. **`/home/z/my-project/src/lib/admin/team-service.ts`** — The admin team service (already 90% complete: `inviteTeamMember`, `acceptInvite`, `listTeamMembers`, `getTeamMember`, `editTeamMember`, `deactivateTeamMember`, `revokeAllSessions`, `listTeamActivity`). Understand the `systemTenant` + `systemUser` workaround for the `TeamInvite.invitedBy` User FK.
3. **`/home/z/my-project/src/lib/team-service.ts`** (536 LOC) — The tenant team service. Has `inviteTeammate`, `acceptInvite`, `listTeammates`, `listPendingInvites`, `updateTeammate`, `removeTeammate`, `setAvailability`, `validateInvite`, `revokeInvite`, `invalidateUserSessions`, `getTeammateScope`. **The `acceptInvite` here is the tenant-side version — different from the admin-side `acceptInvite` in `team-service.ts`.**
4. **`/home/z/my-project/src/app/admin/team/page.tsx`** — The broken admin team page (66 LOC, the Invite button is a placeholder).
5. **`/home/z/my-project/src/components/dashboard/tabs/team-tab.tsx`** (706 LOC) — The tenant-side team tab. Already has `InviteDialog`, `EditScopeDialog`, `ScopeEditor`, `TeammateRow`, `InviteRow` components. Excellent reference for the UI patterns to mirror on the admin side.
6. **`/home/z/my-project/src/app/admin/auth/login/page.tsx`** + **`/home/z/my-project/src/app/admin/auth/2fa/page.tsx`** — Existing admin auth pages. The accept-invite page should match their visual style.
7. **`/home/z/my-project/src/components/auth/auth-view.tsx`** — The tenant auth view. Needs to add an "accept-invite" mode triggered by `?invite=<token>`.
8. **`/home/z/my-project/src/app/page.tsx`** — The home page view-switcher. Needs to detect `?invite=<token>` and pass it to `AuthView` as a prop.
9. **`/home/z/my-project/src/app/api/v1/team/route.ts`** — The tenant team route. **BUG**: returns `{ teammates, me }` but the frontend expects `{ teammates, invites }`.
10. **`/home/z/my-project/src/app/api/v1/team/invite/[token]/route.ts`** — Tenant accept-invite backend (already in place).
11. **`/home/z/my-project/src/app/api/v1/admin/team/invite/accept/route.ts`** — Admin accept-invite backend (already in place).
12. **`/home/z/my-project/prisma/schema.prisma`** lines 552-603 (User model), 1080-1102 (TeamInvite model), and the AdminUser model — for understanding the data shape.
13. **`/home/z/my-project/src/lib/admin/rbac-service.ts`** — The 7 admin roles × 23 sections RBAC matrix. The admin `scope` field uses a different shape (`{ allowedSections, allowedVerticals, maskedPII, ipAllowlist }`) than the tenant `UserScope`.
14. **`/home/z/my-project/src/lib/admin/auth-service.ts`** — Has `enforcePasswordPolicy`, `hashAdminPassword`, `generateTwoFactorSecret`, `verifyTwoFactorToken`, `signAdminJwt`. Used by admin accept-invite.
15. **`/home/z/my-project/src/lib/api-helpers.ts`** — `getAuthContext` (tenant), `getAdminAuthContext` (admin), `setAuthCookie`, `UserScope` type.
16. **`/home/z/my-project/src/lib/store.ts`** + **`/home/z/my-project/src/lib/api-client.ts`** — Frontend state + API client. Used by `team-tab.tsx`.

---

## PREREQUISITES — Run before starting

```bash
cd /home/z/my-project
git pull
bun run lint           # must pass with 0 errors before starting
bun run db:push        # ensure schema is in sync
# Confirm dev server is running on port 3000
curl -s -o /dev/null -w "%{http_code}\n" http://localhost:3000/
```

---

## STEP 1 — Fix the tenant-side `GET /api/v1/team` route (CRITICAL BUG FIX)

**File:** `src/app/api/v1/team/route.ts`

The `GET` handler currently returns only `{ teammates, me }`. The frontend (`team-tab.tsx`) expects `{ teammates, invites }`. Fix the handler to also return pending invites:

```typescript
import { listTeammates, inviteTeammate, listPendingInvites } from "@/lib/team-service"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const [teammates, invites] = await Promise.all([
    listTeammates(ctx.tenant.id),
    ctx.user.role === "owner" ? listPendingInvites(ctx.tenant.id) : Promise.resolve([]),
  ])
  return json({
    teammates,
    invites,           // ← NEW: pending invites (only for owners)
    me: { id: ctx.user.id, role: ctx.user.role, scope: ctx.user.scope },
  })
}
```

**Why only owners get invites:** Pending invites contain email + role + scope — sensitive. Non-owners don't need to see them. The frontend `team-tab.tsx` already only shows the invites panel when `isOwner`.

**Verify:** After this fix, the pending invites panel in `team-tab.tsx` will populate when there are pending invites.

---

## STEP 2 — Wire the admin "Invite" button on `/admin/team`

**File:** `src/app/admin/team/page.tsx` (rewrite, currently 66 LOC → ~400 LOC)

Rebuild the admin team page with:

### 2.1 — Invite dialog
A modal dialog with fields:
- **Email** (required, validated)
- **Role** (dropdown: super_admin / admin / support_agent / billing_agent / onboarding_specialist / compliance_officer / engineering) — default "admin"
- **Personal note** (optional textarea, included in the invite email/log)
- **Scope** (collapsible advanced section):
  - **Allowed sections** (multi-select from the 23 RBAC sections — overrides the role's default permissions)
  - **Allowed verticals** (multi-select from the 11 business verticals: salon, restaurant, clinic, retail, coaching, real-estate, delivery, msme, services, other — empty = all)
  - **Mask PII** (checkbox — when true, the admin sees masked customer phone numbers + emails)
  - **IP allowlist** (textarea — one IP/CIDR per line; empty = no restriction)
- **Submit** button → POST `/api/v1/admin/team` with `{ email, role, scope, personalNote }`
- On success: show the invite URL (`/admin/auth/accept-invite?token=<token>`) with a "Copy link" button + toast "Invite sent to <email>"
- On error: show toast with the error message

### 2.2 — Pending invites panel
Below the page header, before the members table, show a card "Pending Invites (N)" with:
- Each pending invite row: email, role badge, created date, expiry date (red if expired), inviter name
- Per-row actions: "Copy link" (copies `/admin/auth/accept-invite?token=<token>`), "Resend" (POST `/api/v1/admin/team/invites/[id]/resend` — generates new token + extends expiry), "Revoke" (DELETE `/api/v1/admin/team/invites/[id]` — marks expired)
- Uses a new `GET /api/v1/admin/team/invites` endpoint (see Step 5)

### 2.3 — Members table (extended)
Existing table + new columns: Role (with badge), Scope summary (text like "All sections · All verticals · PII masked · 0 IPs"), Last login, 2FA status, Status (Active/Inactive badge), **Actions** column with:
- **Edit role / scope** (opens a dialog same as the invite dialog but pre-filled + PATCH `/api/v1/admin/team/[id]`)
- **Deactivate** (if active; POST `/api/v1/admin/team/[id]/deactivate`) — confirmation prompt
- **Reactivate** (if inactive; POST `/api/v1/admin/team/[id]/reactivate` — NEW route, see Step 5)
- **Revoke sessions** (POST `/api/v1/admin/team/[id]/revoke-sessions` — sets `tokensInvalidAt=now()`)
- **View activity** (opens a side panel with their recent admin audit logs — fetch `GET /api/v1/admin/team/[id]/activity` — NEW route, see Step 5)

### 2.4 — Filters
- Role filter (dropdown with "All roles" + the 7 role names)
- Status filter (All / Active / Inactive)
- Search by email or name
- Pagination (50 per page, like the API Keys page)

### 2.5 — "Last super_admin" guard
Display a banner at the top if there is only 1 active super_admin: "⚠ Only 1 active super_admin — invite another super_admin as a backup." (Useful safety nudge.)

---

## STEP 3 — Create the admin accept-invite page `/admin/auth/accept-invite`

**New file:** `src/app/admin/auth/accept-invite/page.tsx`

This page is the magic-link landing page for admin invites. It does NOT require authentication (the invitee hasn't signed up yet). Flow:

### 3.1 — URL format
`/admin/auth/accept-invite?token=<invite_token>`

### 3.2 — Page flow

**Stage 1 — Validate token (auto, on mount):**
- Show a spinner while calling `GET /api/v1/admin/team/invite/[token]` (NEW route, see Step 5).
- If invalid/expired/already-accepted: show a red error card with the reason + a "Contact the admin who invited you" message.
- If valid: show the invite details — "You've been invited to join MindStack Admin as <Role>" + inviter name + invitee email (read-only) + personal note (if any) + role + scope summary.

**Stage 2 — Set password + 2FA (form):**
- **Name** (text input — defaults to the email username but editable)
- **Password** (password input with strength meter — must pass `enforcePasswordPolicy`: min 12 chars, 1 upper, 1 lower, 1 digit, 1 special)
- **Confirm password** (must match)
- **2FA setup** (mandatory):
  - On form focus, call `POST /api/v1/admin/auth/2fa/setup` (existing) to generate a 2FA secret + QR code URL.
  - Show the QR code (render the `qrCodeUrl` as an `<img>` via Google Charts API: `https://chart.googleapis.com/chart?cht=qr&chs=200x200&chl=<encoded_url>`) — OR use a client-side QR library (`qrcode.react` if installed, else a simple `<a href={qrCodeUrl}>` link with the secret displayed for manual entry)
  - Show the secret in a monospace input for manual entry
  - **6-digit 2FA verification code** input — user types the code from Google Authenticator
  - The submit button is disabled until password matches + 2FA code is 6 digits

**Stage 3 — Submit (POST accept):**
- POST `/api/v1/admin/team/invite/accept` with `{ inviteToken, password, twoFactorSecret, twoFactorToken }`
- On success: store the returned JWT in `localStorage.admin_token`, redirect to `/admin` (admin dashboard)
- On error: show toast + stay on the page (preserve name + password, regenerate 2FA secret if needed)

### 3.3 — Layout
Use the same `min-h-screen flex items-center justify-center bg-gray-50` + `Card w-full max-w-md` style as `admin/auth/login/page.tsx`. Keep it under 1 screen — no scrolling needed.

### 3.4 — Edge cases
- Token missing → red error card "No invite token provided. Check your invite link."
- Token invalid → red error card "This invite is no longer valid."
- Token expired → red error card "This invite has expired. Ask the inviter to resend it."
- Already accepted → red error card "This invite has already been accepted. Log in instead." + link to `/admin/auth/login`
- Email already exists as AdminUser → the backend `inviteTeamMember` rejects this at invite time, but defensively handle it at accept time too.

---

## STEP 4 — Add `?invite=<token>` handling to the tenant auth flow

### 4.1 — `src/app/page.tsx` changes
- On mount, parse `window.location.search` for `invite` query param.
- If present: store it in the app store (`useAppStore`) as `inviteToken` and switch the view to `"auth"` regardless of authentication state (an already-logged-in user clicking an invite link should be logged out + shown the accept-invite form — see Step 4.3 for handling).
- Pass `inviteToken` to `AuthView` as a prop.

### 4.2 — `src/components/auth/auth-view.tsx` changes
- Add a new auth mode `"accept-invite"` (alongside `"signup"` and `"login"`).
- When `inviteToken` prop is set, force the mode to `"accept-invite"`.
- Render an `<AcceptInviteCard>` component (NEW — see 4.3) that:
  - Calls `GET /api/v1/team/invite/[token]` on mount to validate + show the invite details ("Invited by <TenantName> as <Role>" + scope summary)
  - Has form fields: **Name** (text), **Password** (password with min 6 char validation), **Confirm password**
  - On submit: POST `/api/v1/team/invite/[token]` with `{ name, password }` — backend signs JWT + sets cookie + returns the new user
  - On success: redirect to `/` (dashboard) — the `useAppStore.setAuth(user)` will trigger the dashboard view
  - On error: toast + stay on form

### 4.3 — `AcceptInviteCard` component (new)
**New file:** `src/components/auth/accept-invite-card.tsx`

Visual: a `Card` with `CardHeader` "Accept your invitation" + `CardContent`:
- Tenant name (bold) — fetched from the invite validation
- Invited as: <Role badge>
- Scope summary (using the same `scopeSummary()` helper from `team-tab.tsx` — extract it to `src/lib/scope-helpers.ts` so both files share it)
- Name input
- Password input (with show/hide toggle)
- Confirm password input
- Submit button "Join the team"
- Below the form: a small "Already have an account? Log in" link that clears the `inviteToken` from the URL + store and switches to `login` mode

### 4.4 — Already-logged-in user clicks an invite link
If a logged-in user clicks an invite link (e.g. they're already a teammate of another tenant and want to switch tenants — which is rare but possible since `User.email` is globally unique):
- The invite token in the URL takes precedence
- Show a warning card: "You're currently logged in as <email>. Accepting this invite will create a new account. To accept, you'll be logged out first."
- Provide two buttons: "Log out + accept invite" (calls `/api/v1/auth/logout` to clear cookie, then proceeds with accept) and "Stay logged in" (clears the `inviteToken` from URL + store, returns to dashboard)
- Edge case: if the logged-in email matches the invite email, this is a re-acceptance (already-accepted invite) — show "You're already a member of this workspace. Go to dashboard."

---

## STEP 5 — New API routes for admin team management

### 5.1 — `GET /api/v1/admin/team/invite/[token]` (validate token, no auth required)
**New file:** `src/app/api/v1/admin/team/invite/[token]/route.ts`

Returns the invite details if valid (status pending + not expired), so the accept-invite page can render before the user submits. Mirrors the tenant-side `GET /api/v1/team/invite/[token]`.

```typescript
export async function GET(req, { params }) {
  const { token } = await params
  const invite = await db.teamInvite.findUnique({ where: { token } })
  if (!invite) return adminErrorResponse("Invalid invite token", 404)
  if (invite.status === "accepted") return adminErrorResponse("Invite already accepted", 410)
  if (invite.status === "expired" || invite.expiresAt < new Date()) {
    return adminErrorResponse("Invite has expired", 410)
  }
  // Look up the inviter's name (the system user — but we can look up the AdminUser
  // who triggered the invite via the audit log)
  const auditLog = await db.adminAuditLog.findFirst({
    where: { actionType: "team_invite", targetId: invite.id },
    select: { adminUser: { select: { name: true, email: true } } }
  })
  return adminJson({
    valid: true,
    invite: {
      id: invite.id,
      email: invite.email,
      role: invite.role,
      scope: invite.scope ? JSON.parse(invite.scope) : null,
      expiresAt: invite.expiresAt.toISOString(),
      inviterName: auditLog?.adminUser?.name || "MindStack Admin",
      inviterEmail: auditLog?.adminUser?.email || null,
    },
  })
}
```

### 5.2 — `GET /api/v1/admin/team/invites` (list pending, auth required, write access)
**New file:** `src/app/api/v1/admin/team/invites/route.ts`

Returns all pending invites (any status, with filter).

```typescript
export async function GET(req) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "team", "read")
  const sp = req.nextUrl.searchParams
  const status = sp.get("status") || "pending"
  const invites = await db.teamInvite.findMany({
    where: { status },
    orderBy: { createdAt: "desc" },
    take: Number(sp.get("limit") || 50),
    skip: Number(sp.get("offset") || 0),
    select: { id: true, email: true, role: true, scope: true, status: true, createdAt: true, expiresAt: true, acceptedAt: true }
  })
  // Enrich with inviter name from audit log
  const enriched = await Promise.all(invites.map(async (inv) => {
    const audit = await db.adminAuditLog.findFirst({
      where: { actionType: "team_invite", targetId: inv.id },
      select: { adminUser: { select: { name: true, email: true } } }
    })
    return { ...inv, inviterName: audit?.adminUser?.name || "Unknown", inviterEmail: audit?.adminUser?.email || null }
  }))
  return adminJson({ rows: enriched, total: enriched.length })
}
```

### 5.3 — `DELETE /api/v1/admin/team/invites/[id]` (revoke pending, auth required, write)
**New file:** `src/app/api/v1/admin/team/invites/[id]/route.ts`

```typescript
export async function DELETE(req, { params }) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "team", "write")
  const { id } = await params
  const invite = await db.teamInvite.findUnique({ where: { id } })
  if (!invite) return adminErrorResponse("Invite not found", 404)
  if (invite.status !== "pending") return adminErrorResponse("Only pending invites can be revoked", 400)
  await db.teamInvite.update({ where: { id }, data: { status: "expired" } })
  await writeAdminAuditLog({
    adminUserId: ctx.adminUser.id, actionType: "team_invite_revoke", targetType: "team",
    targetId: id, reason: `Revoked invite to ${invite.email}`, ip: ctx.ip, userAgent: ctx.userAgent,
  })
  return adminJson({ ok: true })
}
```

### 5.4 — `POST /api/v1/admin/team/invites/[id]/resend` (refresh token + extend expiry)
**New file:** `src/app/api/v1/admin/team/invites/[id]/resend/route.ts`

```typescript
export async function POST(req, { params }) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "team", "write")
  const { id } = await params
  const invite = await db.teamInvite.findFirst({ where: { id, status: "pending" } })
  if (!invite) return adminErrorResponse("Pending invite not found", 404)
  const newToken = generateToken()
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)
  await db.teamInvite.update({ where: { id }, data: { token: newToken, expiresAt } })
  await writeAdminAuditLog({
    adminUserId: ctx.adminUser.id, actionType: "team_invite_resend", targetType: "team",
    targetId: id, reason: `Resent invite to ${invite.email}`, ip: ctx.ip, userAgent: ctx.userAgent,
  })
  const origin = process.env.APP_ORIGIN || "http://localhost:3000"
  return adminJson({ inviteUrl: `${origin}/admin/auth/accept-invite?token=${newToken}`, expiresAt: expiresAt.toISOString() })
}
```

### 5.5 — `POST /api/v1/admin/team/[id]/reactivate` (reactivate a deactivated admin)
**New file:** `src/app/api/v1/admin/team/[id]/reactivate/route.ts`

```typescript
export async function POST(req, { params }) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "team", "write")
  const { id } = await params
  const target = await db.adminUser.findUnique({ where: { id } })
  if (!target) return adminErrorResponse("Team member not found", 404)
  if (target.isActive) return adminErrorResponse("Already active", 400)
  await db.adminUser.update({ where: { id }, data: { isActive: true } })
  await writeAdminAuditLog({
    adminUserId: ctx.adminUser.id, actionType: "team_reactivate", targetType: "team",
    targetId: id, reason: `Reactivated ${target.email}`, ip: ctx.ip, userAgent: ctx.userAgent,
  })
  return adminJson({ ok: true })
}
```

### 5.6 — `GET /api/v1/admin/team/[id]/activity` (audit history for one admin)
**New file:** `src/app/api/v1/admin/team/[id]/activity/route.ts`

Returns the last 50 audit log entries by this admin (any action type). Useful for the "View activity" side panel.

```typescript
export async function GET(req, { params }) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  assertCanAccess(ctx.adminUser, "team", "read")
  const { id } = await params
  const rows = await db.adminAuditLog.findMany({
    where: { adminUserId: id },
    orderBy: { createdAt: "desc" },
    take: 50,
    select: { id: true, actionType: true, targetType: true, targetId: true, reason: true, ip: true, createdAt: true }
  })
  return adminJson({ rows, total: rows.length })
}
```

### 5.7 — Extend the existing `acceptInvite` in `src/lib/admin/team-service.ts`
The current `acceptInvite` works but should:
- Re-validate the token is still pending (race condition protection)
- Reject if the AdminUser with that email already exists (extra safety)
- Auto-name from email username if the invitee didn't provide a name (currently uses `invite.email.split("@")[0]` — keep)
- Sign the JWT with the admin scope parsed from the invite's scope JSON
- Update `lastLogin` to now
- Return the JWT in the response (already done)

No code changes needed here — just verify it still works after Step 5.1-5.6.

---

## STEP 6 — Admin scope editor component (shared between invite + edit)

**New file:** `src/components/admin/admin-scope-editor.tsx`

A reusable React component for editing the admin `scope` JSON shape:
```typescript
{
  allowedSections: string[] | null,     // null = all 23 sections
  allowedVerticals: string[] | null,    // null = all 11 verticals
  maskedPII: boolean,                   // mask customer phone/email
  ipAllowlist: string[],                // empty = no restriction
}
```

Component props:
```typescript
<AdminScopeEditor
  scope: AdminScope | null
  onChange: (scope: AdminScope) => void
  roleName: string  // for context: "Default for <role>: <read|write|none> per section"
/>
```

UI:
- **Sections** multi-select (uses shadcn `Command` + `Badge` chips). Default null (all). When user deselects all → null. Shows the 23 sections grouped: "Core" (dashboard, tenants, team), "Operations" (support, billing, onboarding, compliance), "AI" (ai_employees, copilot_tools, asset_promos, feature_flags), "Infrastructure" (analytics, integrations, reports, incidents), "Channel" (white_label, bulk, kb, audit_log, impersonation, notifications, settings, api_keys).
- **Verticals** multi-select (11 verticals: salon, restaurant, clinic, retail, coaching, real_estate, delivery, msme, services, other, all). Default null (all).
- **Mask PII** switch (shadcn `Switch`).
- **IP allowlist** textarea (one IP or CIDR per line; placeholder "0.0.0.0/0 for any; empty for no restriction").

Used by:
- The invite dialog on `/admin/team` (Step 2.1)
- The edit dialog on `/admin/team` (Step 2.3)

---

## STEP 7 — Audit logging for tenant-side team actions

The admin side already uses `writeAdminAuditLog`. The tenant side currently has no equivalent — tenant team actions (invite sent, accepted, revoked, scope edited, member deactivated, sessions revoked) are not logged to `AdminAuditLog`. Add a tenant-side audit log helper.

### 7.1 — New helper `writeTenantTeamAuditLog`
**Add to:** `src/lib/admin/audit-log-service.ts` (or new file `src/lib/tenant-audit-log.ts`)

```typescript
export async function writeTenantTeamAuditLog(params: {
  tenantId: string
  actorUserId: string    // User.id of the tenant owner/admin doing the action
  actionType: "tenant_team_invite" | "tenant_team_accept" | "tenant_team_revoke" | "tenant_team_resend" | "tenant_team_role_change" | "tenant_team_scope_change" | "tenant_team_deactivate" | "tenant_team_reactivate" | "tenant_team_session_revoke"
  targetType: "tenant_team"
  targetId: string       // User.id or TeamInvite.id
  reason: string
  metadata?: any
  ip?: string
  userAgent?: string
}): Promise<void> {
  // We use the AdminAuditLog table but with adminUserId = "tenant:<actorUserId>"
  // since AdminAuditLog.adminUserId has a FK to AdminUser. We need to either:
  //   (a) make adminUserId nullable + store the actorUserId in metadata
  //   (b) create a system AdminUser for "Tenant Team Actions"
  // Approach (a) is cleaner — modify the schema to make adminUserId nullable.
  await db.adminAuditLog.create({
    data: {
      adminUserId: null,           // null = tenant-side action (not an AdminUser)
      actionType: params.actionType,
      targetType: params.targetType,
      targetId: params.targetId,
      reason: params.reason,
      metadata: JSON.stringify({ tenantId: params.tenantId, actorUserId: params.actorUserId, ...params.metadata }),
      ip: params.ip || null,
      userAgent: params.userAgent || null,
    },
  })
}
```

### 7.2 — Schema change: make `AdminAuditLog.adminUserId` nullable
**File:** `prisma/schema.prisma`

Find the `AdminAuditLog` model and change:
```prisma
adminUserId  String
adminUser    AdminUser @relation(fields: [adminUserId], references: [id], onDelete: Cascade)
```
to:
```prisma
adminUserId  String?
adminUser    AdminUser? @relation(fields: [adminUserId], references: [id], onDelete: SetNull)
```

Run `bun run db:push` after this change. **Note:** this is a non-breaking change since `adminUserId` becomes nullable — existing rows keep their values.

### 7.3 — Wire the helper into `src/lib/team-service.ts`
Add `writeTenantTeamAuditLog` calls in:
- `inviteTeammate` (after creating the TeamInvite)
- `acceptInvite` (after creating the User)
- `revokeInvite` (after marking expired)
- `updateTeammate` (after every update — log role + scope changes separately)
- `removeTeammate` (after deactivation)
- `invalidateUserSessions` (after setting tokensInvalidAt)

The `actorUserId` is passed from the route handler (the calling user's `ctx.user.id`).

### 7.4 — Wire route handlers to pass `actorUserId` + IP + user-agent
The existing routes in `src/app/api/v1/team/` need to pass `ctx.user.id`, `ctx.ip`, `ctx.userAgent` to the service functions. Currently they only pass `tenantId` + `invitedBy` — add the audit log context.

---

## STEP 8 — Tenant-side accept-invite UX polish

### 8.1 — Show the invite details prominently
The `AcceptInviteCard` (Step 4.3) should show:
- **Workspace name** (the tenant's `name` field, fetched from `GET /api/v1/team/invite/[token]` response — extend the backend to include `tenantName`)
- **Invited by** (the inviter's name — fetched from the User who created the invite)
- **Role** (badge: Owner/Admin/Viewer)
- **Scope summary** (the 6-field scope, formatted by `scopeSummary()` — extract to `src/lib/scope-helpers.ts`)
- **Expiry** (date — red if within 24h)

### 8.2 — Extend the tenant accept-invite backend
**File:** `src/app/api/v1/team/invite/[token]/route.ts`

The `GET` handler currently returns `{ valid, invite }`. Extend the invite object to include `tenantName` + `inviterName`:

```typescript
export async function GET(req, { params }) {
  const { token } = await params
  const result = await validateInvite(token)
  if (!result.valid) return errorResponse(result.reason, 410)
  // Enrich with tenant + inviter names
  const tenant = await db.tenant.findUnique({
    where: { id: result.invite.tenantId },
    select: { name: true, businessType: true }
  })
  const inviter = await db.user.findUnique({
    where: { id: result.invite.invitedBy },
    select: { name: true, email: true }
  })
  return json({
    valid: true,
    invite: {
      ...result.invite,
      tenantName: tenant?.name || "Unknown",
      tenantBusinessType: tenant?.businessType,
      inviterName: inviter?.name || inviter?.email || "Unknown",
    },
  })
}
```

### 8.3 — Share `scopeSummary` helper
**New file:** `src/lib/scope-helpers.ts`

Extract the `scopeSummary()` function from `team-tab.tsx` (lines 106-122) and export it. Update `team-tab.tsx` to import from `@/lib/scope-helpers`. Use the same helper in `accept-invite-card.tsx`.

---

## STEP 9 — Tests

### 9.1 — Admin team tests
**New file:** `tests/admin-team-invite.test.ts`

Tests:
1. `inviteTeamMember` — creates TeamInvite with correct fields + audit log
2. `inviteTeamMember` rejects duplicate email (already an AdminUser)
3. `inviteTeamMember` rejects duplicate pending invite
4. `acceptInvite` — happy path: creates AdminUser + marks invite accepted + returns JWT
5. `acceptInvite` rejects expired token
6. `acceptInvite` rejects already-accepted token
7. `acceptInvite` rejects invalid 2FA token
8. `acceptInvite` enforces password policy
9. `listTeamMembers` — filters by role + isActive + lastLogin range
10. `editTeamMember` — happy path: updates role + scope
11. `editTeamMember` rejects self-role-change (privilege escalation prevention)
12. `editTeamMember` rejects last-super-admin role change
13. `deactivateTeamMember` — happy path: sets isActive=false + tokensInvalidAt
14. `deactivateTeamMember` rejects last-super-admin deactivation
15. `revokeAllSessions` — sets tokensInvalidAt
16. `listTeamActivity` — filters by adminUserId + actionType + date range
17. **NEW** `GET /api/v1/admin/team/invite/[token]` — valid token returns invite details
18. **NEW** `GET /api/v1/admin/team/invite/[token]` — invalid token returns 404
19. **NEW** `GET /api/v1/admin/team/invite/[token]` — expired token returns 410
20. **NEW** `GET /api/v1/admin/team/invites` — returns pending invites
21. **NEW** `DELETE /api/v1/admin/team/invites/[id]` — revokes pending invite
22. **NEW** `POST /api/v1/admin/team/invites/[id]/resend` — generates new token + extends expiry
23. **NEW** `POST /api/v1/admin/team/[id]/reactivate` — reactivates deactivated admin
24. **NEW** `GET /api/v1/admin/team/[id]/activity` — returns audit log entries
25. RBAC: super_admin can invite, admin cannot (only read), support_agent cannot (none)

### 9.2 — Tenant team tests
**New file:** `tests/tenant-team-invite.test.ts`

Tests:
1. `inviteTeammate` — creates TeamInvite with correct fields
2. `inviteTeammate` rejects duplicate email (User.email is globally unique)
3. `inviteTeammate` rejects duplicate pending invite
4. `inviteTeammate` rejects when team-seats limit reached (uses `checkTeamSeatsLimit`)
5. `acceptInvite` — happy path: creates User + marks invite accepted
6. `acceptInvite` rejects expired token
7. `acceptInvite` rejects already-accepted token
8. `acceptInvite` rejects if User with that email already exists (race condition)
9. `listTeammates` — returns all users for tenant
10. **NEW** `GET /api/v1/team` returns `{ teammates, invites, me }` (bug fix verification)
11. **NEW** `GET /api/v1/team` only returns `invites` when caller is owner
12. `listPendingInvites` — returns pending invites for tenant
13. `updateTeammate` — happy path: updates name + role + scope
14. `updateTeammate` invalidates sessions when scope is tightened
15. `updateTeammate` invalidates sessions when role downgraded to viewer
16. `updateTeammate` does NOT invalidate on role upgrade
17. `removeTeammate` — sets isActive=false + tokensInvalidAt + unassigns conversations
18. `removeTeammate` rejects removing the owner
19. `validateInvite` — returns valid for pending + non-expired token
20. `validateInvite` — returns invalid for expired/accepted/revoked token
21. `revokeInvite` — marks pending invite as expired
22. `setAvailability` — toggles available/away
23. `invalidateUserSessions` — sets tokensInvalidAt
24. **NEW** `writeTenantTeamAuditLog` — creates AdminAuditLog with adminUserId=null
25. **NEW** `GET /api/v1/team/invite/[token]` returns tenantName + inviterName

### 9.3 — Acceptance
```bash
cd /home/z/my-project
bun run lint
bun run db:push
bun tests/admin-team-invite.test.ts
bun tests/tenant-team-invite.test.ts
bun tests/admin-rbac.test.ts          # no regression
bun tests/admin-team.test.ts          # no regression (existing 15 assertions)
# All existing admin tests still pass (449 + new ~50 = ~500 assertions)
```

---

## STEP 10 — Agent Browser end-to-end verification

### 10.1 — Admin invite flow
1. Login as super_admin at `/admin/auth/login` (`admin@mindstack.ai` / `MindStack@2026`).
2. Navigate to `/admin/team`.
3. Verify the "Invite" button now opens a dialog (not a no-op).
4. Fill in: email=`newadmin@mindstack.ai`, role=`support_agent`, personal note=`Welcome to the team`, scope=mask PII=true.
5. Submit → verify toast "Invite sent to newadmin@mindstack.ai".
6. Verify the new invite appears in the "Pending Invites" panel.
7. Click "Copy link" → verify the URL is `/admin/auth/accept-invite?token=<token>`.
8. Open a new browser session, navigate to that URL.
9. Verify the accept-invite page renders with: "You've been invited to join MindStack Admin as support_agent" + inviter name + scope summary.
10. Fill in name, password (passing policy), 2FA setup (scan QR + enter code).
11. Submit → verify redirect to `/admin` (admin dashboard) + JWT stored.
12. Navigate back to `/admin/team` (as super_admin) → verify the new admin appears in the members table as active.
13. Click "Edit" on the new admin → change role to `admin` → submit → verify the role badge updates.
14. Click "Deactivate" → confirm → verify the status badge changes to "Inactive".
15. Click "Reactivate" → verify the status badge changes back to "Active".
16. Click "Revoke sessions" → verify a toast appears.
17. Click "View activity" → verify the side panel shows audit log entries for: invite sent, invite accepted, role changed, deactivated, reactivated, sessions revoked.

### 10.2 — Tenant invite flow
1. Login as a tenant owner (any tenant with `role: "owner"`).
2. Navigate to the dashboard → Team tab.
3. Verify the "Invite teammate" button works (it already does in the current `team-tab.tsx`).
4. Fill in: email=`newteammate@example.com`, role=`admin`, scope=allow all channels, mask phone numbers=true.
5. Submit → verify the invite URL is displayed.
6. **Critical:** verify the "Pending Invites" panel now shows the invite (this was broken before Step 1).
7. Copy the invite URL, open a new browser session, navigate there.
8. Verify the `AcceptInviteCard` renders with: "Invited by <TenantName> as Admin" + scope summary.
9. Fill in name + password → submit → verify redirect to dashboard + new teammate is logged in.
10. As the owner, click "Edit scope" on the new teammate → restrict to one channel → submit → verify the scope updates.
11. Click "Deactivate" → confirm → verify the teammate is shown as inactive.
12. Click "Reactivate" → verify active again.
13. Open the admin panel → audit log → verify entries appear for the tenant team actions (invite sent, accepted, scope changed, deactivated, reactivated) with `adminUserId: null` + metadata showing the tenant + actor user.

### 10.3 — Edge cases
- Expired invite link → both admin + tenant accept-invite pages show the red error card.
- Already-accepted invite link → both show the "already accepted" error.
- Invalid token → both show the "invalid token" error.
- Already-logged-in tenant user clicks invite link → shows the "Log out + accept" warning card.
- Last super_admin guard → deactivate the only super_admin → verify 400 error "Cannot deactivate the last super_admin".
- Team seats limit → reach the tenant's plan limit → verify `inviteTeammate` rejects with "Team seat limit reached".

### 10.4 — Screenshots to capture
- `preview-admin-team-page.png` — `/admin/team` with members table + pending invites panel
- `preview-admin-invite-dialog.png` — Invite dialog with all fields
- `preview-admin-accept-invite.png` — `/admin/auth/accept-invite?token=...` with 2FA QR
- `preview-admin-edit-scope.png` — Edit scope dialog
- `preview-tenant-team-tab.png` — Tenant dashboard Team tab with pending invites
- `preview-tenant-accept-invite.png` — `/?invite=...` accept-invite card
- `preview-admin-audit-log.png` — Audit log showing both admin + tenant team actions

---

## STEP 11 — Deliverables

Save implementation report to:
`/home/z/my-project/backups/ADMIN-PANEL-20261012/TEAM-INVITATION-IMPLEMENTATION/IMPLEMENTATION-REPORT.md`

Append worklog entry `ADMIN-PANEL-TEAM-INVITATION-IMPL-20261013` to `/home/z/my-project/worklog.md` using the standard template.

Commit to git with message:
```
Team Invitation + Onboarding + Access Control — End-to-End

- Admin panel: wire Invite button, add accept-invite page with 2FA, add
  pending invites panel, teammate management actions (edit/deactivate/
  reactivate/revoke sessions/view activity), 6 new API routes
- Tenant workspace: fix GET /api/v1/team bug (now returns invites), add
  ?invite=<token> handling in page.tsx + auth-view.tsx, new AcceptInviteCard
  component, share scopeSummary helper
- New: AdminScopeEditor reusable component, writeTenantTeamAuditLog helper
- Schema: AdminAuditLog.adminUserId now nullable (tenant-side actions)
- Tests: 50+ new assertions across admin-team-invite + tenant-team-invite
- All 22 existing admin tests still pass (449 assertions, no regression)
- Agent Browser: full end-to-end verification of both flows

Task ID: ADMIN-PANEL-TEAM-INVITATION-IMPL-20261013
```

---

## CRITICAL — DO NOT

- **DO NOT** remove the existing `team-service.ts` accept-invite flow (it works) — just add the frontend UI for it.
- **DO NOT** change the tenant `UserScope` shape (`allowedChannelIds`, `allowedLabelIds`, `maskPhoneNumbers`, `canSendReplies`, `canManageTeam`, `canUseBulkActions`) — it's used by the inbox-service scope enforcement.
- **DO NOT** change the admin `scope` shape (`allowedSections`, `allowedVerticals`, `maskedPII`, `ipAllowlist`) — it's used by the RBAC service + IP allowlist check.
- **DO NOT** break the existing `team-tab.tsx` UI — only add the accept-invite card to `auth-view.tsx` and fix the GET /api/v1/team route.
- **DO NOT** skip the 2FA enrollment on the admin accept-invite page — it's mandatory for admin accounts (security requirement).
- **DO NOT** skip the audit log — every team action (invite, accept, revoke, edit, deactivate, reactivate, session revoke) MUST be logged.
- **DO NOT** store plaintext passwords anywhere — use `hashPassword` (tenant) / `hashAdminPassword` (admin) as the existing services do.
- **DO NOT** send real emails — both flows return a shareable URL for the inviter to copy. Email sending is a future enhancement.
- **DO NOT** use `bun run build`.
- **DO NOT** modify any admin routes outside the `team` namespace without a clear reason.
- **DO NOT** forget the "last super_admin" guard — the existing `deactivateTeamMember` and `editTeamMember` enforce it; make sure the UI surfaces the error clearly.

---

## ACCEPTANCE CHECKLIST

- [ ] `bun run lint` — 0 errors
- [ ] `bun run db:push` — schema in sync (with the nullable `AdminAuditLog.adminUserId` change)
- [ ] `tests/admin-team-invite.test.ts` — all 25 tests pass
- [ ] `tests/tenant-team-invite.test.ts` — all 25 tests pass
- [ ] All 22 existing admin tests pass (449 assertions — no regression)
- [ ] Dev server running on port 3000
- [ ] Agent Browser: admin invite flow works end-to-end (login → /admin/team → invite → copy link → /admin/auth/accept-invite → set password + 2FA → /admin dashboard → /admin/team shows new member)
- [ ] Agent Browser: tenant invite flow works end-to-end (login → dashboard → Team tab → invite → copy link → /?invite=... → AcceptInviteCard → set name + password → dashboard)
- [ ] Agent Browser: pending invites panel shows on both admin + tenant sides (was broken on tenant side before)
- [ ] Agent Browser: all teammate management actions work (edit, deactivate, reactivate, revoke sessions, view activity)
- [ ] Agent Browser: audit log shows entries for every team action
- [ ] Screenshots saved (7 listed in Step 10.4)
- [ ] Implementation report saved
- [ ] Worklog entry appended
- [ ] Git commit pushed

---

## ARCHITECTURE DIAGRAM

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                              ADMIN PANEL                                    │
│                                                                             │
│  /admin/team                            /admin/auth/accept-invite           │
│  ┌─────────────────────────────┐        ┌──────────────────────────────┐    │
│  │ Invite button → dialog     │        | Stage 1: Validate token     │    │
│  │  - Email                   │        | Stage 2: Set password + 2FA │    │
│  │  - Role (7 options)        │        |   - Password (policy)        │    │
│  │  - Personal note           │        |   - 2FA QR code              │    │
│  │  - Scope editor            │        |   - 6-digit verification    │    │
│  │    · allowedSections       │        | Stage 3: Submit + sign in   │    │
│  │    · allowedVerticals      │        └──────────────┬───────────────┘    │
│  │    · maskedPII             │                       │                    │
│  │    · ipAllowlist           │                       │                    │
│  │ Pending Invites panel      │                       │                    │
│  │  - Copy link               │                       │                    │
│  │  - Resend                  │                       │                    │
│  │  - Revoke                  │                       │                    │
│  │ Members table              │                       │                    │
│  │  - Edit role/scope         │                       │                    │
│  │  - Deactivate              │                       │                    │
│  │  - Reactivate              │                       │                    │
│  │  - Revoke sessions         │                       │                    │
│  │  - View activity           │                       │                    │
│  └────────┬────────────────────┘                       │                    │
│           │                                            │                    │
│           ▼                                            ▼                    │
│  ┌────────────────────────────────────────────────────────────────────┐    │
│  │                  API ROUTES (admin)                                 │    │
│  │  GET    /api/v1/admin/team                          (list)          │    │
│  │  POST   /api/v1/admin/team                          (invite)        │    │
│  │  GET    /api/v1/admin/team/[id]                     (detail)       │    │
│  │  PATCH  /api/v1/admin/team/[id]                     (edit)         │    │
│  │  POST   /api/v1/admin/team/[id]/deactivate          (deactivate)   │    │
│  │  POST   /api/v1/admin/team/[id]/reactivate  (NEW)   (reactivate)   │    │
│  │  POST   /api/v1/admin/team/[id]/revoke-sessions     (revoke)       │    │
│  │  GET    /api/v1/admin/team/[id]/activity    (NEW)   (audit history)│    │
│  │  GET    /api/v1/admin/team/invites          (NEW)   (list pending) │    │
│  │  DELETE /api/v1/admin/team/invites/[id]     (NEW)   (revoke)       │    │
│  │  POST   /api/v1/admin/team/invites/[id]/resend (NEW) (resend)      │    │
│  │  GET    /api/v1/admin/team/invite/[token]   (NEW)   (validate)     │    │
│  │  POST   /api/v1/admin/team/invite/accept           (accept)        │    │
│  │  GET    /api/v1/admin/team/roles                          (roles)   │    │
│  └────────────────────────────────────────────────────────────────────┘    │
│                                  │                                          │
└──────────────────────────────────┼──────────────────────────────────────────┘
                                   │
                                   ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│                       team-service.ts (admin)                               │
│  inviteTeamMember · acceptInvite · listTeamMembers · getTeamMember ·       │
│  editTeamMember · deactivateTeamMember · revokeAllSessions ·              │
│  listTeamActivity                                                           │
└─────────────────────────────────────────────────────────────────────────────┘
                                   │
                                   ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│                       Prisma: AdminUser + TeamInvite                        │
│  AdminUser.scope JSON: { allowedSections, allowedVerticals, maskedPII,      │
│                           ipAllowlist }                                     │
│  TeamInvite: tenantId, email, role, scope, invitedBy (User FK), token,     │
│              status, expiresAt                                              │
└─────────────────────────────────────────────────────────────────────────────┘



┌─────────────────────────────────────────────────────────────────────────────┐
│                          TENANT WORKSPACE                                   │
│                                                                             │
│  Dashboard → Team tab                          /?invite=<token>            │
│  ┌───────────────────────────────────┐      ┌───────────────────────────┐ │
│  │ team-tab.tsx (already 706 LOC)    │      │ AcceptInviteCard (NEW)    │ │
│  │  - Invite teammate dialog         │      │  - Shows tenant name      │ │
│  │  - Pending invites panel (FIXED)  │      │  - Invited by name        │ │
│  │  - Teammates list                 │      │  - Role badge            │ │
│  │  - Edit scope dialog              │      │  - Scope summary         │ │
│  │  - Deactivate / Reactivate         │      │  - Name input            │ │
│  │  - Revoke sessions                │      │  - Password input         │ │
│  └────────┬──────────────────────────┘      │  - Submit → /api/v1/team/ │ │
│           │                                  │     invite/[token]       │ │
│           │                                  └────────────┬──────────────┘ │
│           ▼                                               │                 │
│  ┌────────────────────────────────────────────────────────────────────┐   │
│  │                  API ROUTES (tenant)                                │   │
│  │  GET    /api/v1/team                          (list + invites FIX)  │   │
│  │  POST   /api/v1/team                          (invite)              │   │
│  │  PATCH  /api/v1/team/[id]                     (update scope)       │   │
│  │  POST   /api/v1/team/[id]                     (deactivate/reactive)│   │
│  │  GET    /api/v1/team/invites                  (list pending)        │   │
│  │  DELETE /api/v1/team/invites/[id]             (revoke)             │   │
│  │  POST   /api/v1/team/invites/[id]             (resend)             │   │
│  │  GET    /api/v1/team/invite/[token]           (validate + enrich)  │   │
│  │  POST   /api/v1/team/invite/[token]           (accept + sign in)   │   │
│  └────────────────────────────────────────────────────────────────────┘   │
│                                  │                                          │
└──────────────────────────────────┼──────────────────────────────────────────┘
                                   │
                                   ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│                       team-service.ts (tenant)                              │
│  inviteTeammate · acceptInvite · listTeammates · listPendingInvites ·      │
│  updateTeammate · removeTeammate · setAvailability · validateInvite ·      │
│  revokeInvite · invalidateUserSessions · getTeammateScope                  │
│  + NEW writeTenantTeamAuditLog calls in every action                       │
└─────────────────────────────────────────────────────────────────────────────┘
                                   │
                                   ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│            Prisma: User + TeamInvite + AdminAuditLog (nullable)             │
│  User.scope JSON: { allowedChannelIds, allowedLabelIds, maskPhoneNumbers,  │
│                    canSendReplies, canManageTeam, canUseBulkActions }       │
│  AdminAuditLog.adminUserId: nullable (null = tenant-side action)           │
└─────────────────────────────────────────────────────────────────────────────┘
```

---

## NEXT PHASE HANDOFF

After this implementation, the next enhancements would be:
- **Email sending**: Wire `inviteTeamMember` + `inviteTeammate` to actually send emails via SMTP (Resend, SendGrid, or AWS SES). Currently both return a shareable URL.
- **SSO integration**: Allow admins to sign in via Google Workspace / Microsoft Entra ID instead of password + 2FA.
- **SCIM provisioning**: For enterprise tenants, support SCIM 2.0 so the tenant's IdP can auto-provision/deprovision users.
- **Bulk invite**: Allow the owner to invite up to 50 teammates at once via CSV upload.
- **Role templates**: Pre-defined scope templates (e.g. "Front desk", "Content writer", "Billing manager") the owner can pick from instead of configuring each scope field.
- **Invite expiration reminders**: 24h before an invite expires, send a reminder email to the invitee.
- **Audit log retention policy**: Auto-purge tenant-side audit logs after 1 year (configurable per tenant).
- **Admin team chat**: A Slack-like internal chat for the admin team (separate from tenant support tickets).

---

**END OF IMPLEMENTATION PROMPT**
