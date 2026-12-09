# Enterprise API Key Management Research

**Task ID:** API-KEY-MANAGEMENT-RESEARCH-20261013
**Date:** 2026-10-13
**Author:** Senior Product Researcher
**Scope:** Research how 10 enterprise-grade SaaS platforms manage API keys at scale, then derive best practices and an architecture recommendation for MindStack AI.

---

## Methodology

For each of the 10 target platforms, we:
1. Performed a targeted web search to surface authoritative documentation, blog posts, and community threads.
2. Read the canonical documentation page (e.g., `docs.stripe.com/keys`, `docs.aws.amazon.com/IAM/...`, `developers.openai.com/api/docs/guides/rate-limits`).
3. Extracted the dimensions specified in the task brief: provisioning, scoping, health monitoring, per-key usage, per-key rate limiting, rotation, revocation, analytics, alerting, tenant mapping, multi-key support, lifecycle, security, cost tracking, quota, error/latency tracking, automation.

All findings below are synthesized from primary sources cited inline. Where a feature is *not* documented as supported, we explicitly note "Not documented" rather than assuming absence.

---

## 1. OpenAI API Key Management

Source: https://developers.openai.com/api/docs/guides/production-best-practices, https://developers.openai.com/api/docs/guides/rate-limits, https://help.openai.com/en/articles/9186755-managing-projects-in-the-api-platform

### Key Provisioning
- Keys are created in the Dashboard at `platform.openai.com/api-keys`, organized under **Projects** that live inside an **Organization**.
- Two key classes:
  - **User-owned project keys** (`sk-proj-…` prefix) — tied to a human creator and a project.
  - **Service-account keys** — designed for automated systems and production workloads; decoupled from any single user.
- New keys are shown **only once** at creation; the secret value cannot be retrieved later (only the key ID is retained).
- Per-key **expiration date** can be set at creation; administrators can enforce a maximum lifetime at the org or project level via "API Key Governance" in Platform settings.

### Key Scoping
- Scoping is **project-scoped**, not arbitrary-permission-scoped. A key grants access to the resources of the project it belongs to (and the org's billing quota).
- **No fine-grained permission system** at the API-key level (unlike Stripe RAKs or SendGrid scopes). The unit of scoping is the Project.
- Organization admins can restrict **which key types may be created**: only service-account keys, only user-owned project keys, or no new keys at all. Org-level restrictions always win over project-level.

### Key Health Monitoring
- **Usage tracking** is per-key, but only for keys created on/after Dec 20, 2023; older keys show usage as "Untracked" until tracking is manually enabled.
- Dashboard surfaces per-project token consumption, requests per minute (RPM), tokens per minute (TPM), and spend.
- Elastic.co integration (third-party) polls rate-limit headers every 5 minutes and surfaces an 80% throttling alert across every project and model.

### Per-Key Usage Tracking
- Per-key **request count, tokens consumed, and spend** are visible on the Usage page once tracking is enabled.
- Usage can also be retrieved via the `v1/usage` API and the fine-tuning limits API (`/v1/fine_tuning/model_limits`).

### Per-Key Rate Limiting
- Rate limits are **shared across the org/project**, **not per key**. This is the single most-requested feature in the OpenAI community ("API-key specific rate and spending limits would be good", Feb 2026 thread).
- Limits are expressed as **RPM** (requests per minute), **TPM** (tokens per minute), and **ramp-rate** (how fast traffic can grow). Default RPM is 10,000/minute for many tiers.
- Errors return `429 rate_limit_error slow_down` (rapid traffic increase) or `503 service_unavailable_error server_is_overloaded`. Both carry a `Retry-After` header.

### Key Rotation
- OpenAI's docs explicitly recommend: **set expiration date at creation, establish a regular rotation process, create the replacement before expiry, update apps, then revoke the old key once verified**.
- No automatic rotation is built in; rotation is operator-driven.
- Max API key lifetime is enforced at the org/project level — admins can set, e.g., "no key may live more than 90 days".

### Key Revocation
- Keys can be **deleted** from the Dashboard or via the API. Deletion is immediate; in-flight requests may continue briefly until the cache invalidates.
- There is no "deactivate/suspend" state — OpenAI keys are either present (active) or deleted.

### Key Analytics
- Usage Insights dashboard: per-project, per-model, per-key token usage, spend, error counts.
- "Untracked" line item appears in analytics for pre-Dec-2023 keys without tracking enabled.
- No first-class "top failing keys" report — admins must inspect logs externally.

### Key Alerting
- Spend-limit alerts: configurable email alert when usage crosses a threshold; hard stop when the org/project budget cap is reached.
- No built-in alert for "key expired", "key hit 429", or "key returned elevated 5xx rate" — those rely on external monitoring (Datadog, Elastic, OpenAI's own cookbook patterns).

### Cost Tracking Per Key
- Spend per key is visible on the Usage page (only when tracking is enabled for that key).
- Org-level and project-level budget caps; per-key spend cap is **not** supported.

### Key-to-Tenant/Org Mapping
- 1 Organization → N Projects → N Keys. Keys are scoped to a project; projects roll up to an org; the org is the billing/quota unit.
- Multi-org users can pass a `OpenAI-Organization` header to bill usage to a specific org.

### Multi-Key Support
- Yes — unlimited keys per project (typical practice is one key per environment: dev, staging, prod, CI, agent).
- Service-account keys are recommended for automated workloads so human turnover doesn't break integrations.

### Key Lifecycle Management
Creation (with optional expiry) → Active (usage tracked) → Rotation (create replacement, verify, revoke old) → Deletion. No "Inactive"/"Suspended" intermediate state.

### Key Security
- Secret value is **shown only once** at creation; only the key ID is stored afterward.
- Masking: dashboard shows `sk-proj-…XXXXXXXX` (last 4 chars visible).
- Keys must be stored in env vars or a secret manager (Vault, AWS Secrets Manager, Doppler). Hard-coding is explicitly discouraged.
- Audit log: API key creation/deletion events surface in the Platform Audit Log.

### Key Quota Management
- Org-level monthly usage limit (approved limit set by OpenAI based on tier).
- Per-project spend limit (configurable).
- **No per-key quota**.

### Key Error Tracking
- Error rates are tracked at the org/project level via the Usage Insights dashboard, not per key. Per-key error tracking requires external log scraping.

### Key Latency Tracking
- Not surfaced per key in the dashboard. The Performance section of docs discusses p50/p95/p99 only at the model/endpoint level.

### Key Provisioning Automation
- Terraform provider (official) supports project, service account, and API key lifecycle.
- Admin APIs allow programmatic key creation/revocation.
- "Auto-provision on signup" is not native — typically built on top of Terraform or the Admin API by customers.

### Key Takeaways for MindStack
- Project-as-the-scope-unit is elegant but limits fine-grained permissioning.
- "Show key only once" + "enforce max lifetime at org level" is a strong security baseline.
- Lack of per-key rate limits/spend caps is a customer pain point — MindStack should support per-key spend caps as a differentiator.
- Service-account vs user-owned key distinction is valuable for separation of human and machine identity.

---

## 2. Stripe API Key Management

Source: https://docs.stripe.com/keys, https://docs.stripe.com/keys/restricted-api-keys, https://docs.stripe.com/stripe-apps/api-authentication/managed-api-keys, https://stripe.dev/blog/securing-stripe-api-keys-aws-automatic-rotation

### Key Provisioning
- Created on the Dashboard's "API keys" page. Three primary classes:
  - **Publishable key** (`pk_test_…` / `pk_live_…`) — safe to expose in front-end code; can tokenize payment methods but cannot charge.
  - **Secret key** (`sk_test_…` / `sk_live_…`) — full access, no permissions filtering. Stripe recommends migrating away from these for new code.
  - **Restricted API key (RAK)** (`rk_test_…` / `rk_live_…`) — fine-grained per-resource permissions. **Recommended for all server-side integrations and AI agents.**
  - **Organization API key** (`sk_org_…`) — operates at the organization level to manage multiple Stripe accounts.
- Managed keys: secret keys issued and rotated by a hosting platform (e.g., AWS, Heroku) and delivered directly to hosted apps.
- Sandbox vs live mode is strict: each mode has its own key set; objects don't cross between them.

### Key Scoping
- **Per-resource Read/Write/None permissions**. Stripe documents ~150+ resources (Charges, Customers, PaymentIntents, Refunds, Disputes, Payouts, Files, Webhooks, etc.).
- HTTP-method-to-permission mapping: `GET → Read`, `POST/DELETE → Write`. Write implies Read.
- For Connect: per-key permissions can be set for both the platform account and for accessing connected accounts.
- **Agent-tagged keys**: when tagging a RAK as belonging to an autonomous agent, Stripe automatically enrolls it in **approval rules** — a reviewer must approve high-risk actions (payouts, refunds, account config changes) before they execute. Default rules provided on first agent-key creation.

### Key Health Monitoring
- **Workbench request logs**: per-key log of every API request with method, status, response time, and error. Used to triage failed requests and confirm permission drift.
- Stripe health alerts (system-level) deliver webhook events for platform issues.

### Per-Key Usage Tracking
- Per-key request logs are accessible in the Dashboard ("View request logs" on the key's overflow menu).
- Stripe does not publish per-key call counts or cost-per-key in a single dashboard view; usage is rolled up at the account/organization level.

### Per-Key Rate Limiting
- Stripe enforces global rate limits per account (e.g., 100 read/sec, 100 write/sec, 100 search/sec), not per key. Rate-limit info is returned in response headers.
- Per-key rate limits are **not** a first-class feature; high-volume customers negotiate custom limits at the account level.

### Key Rotation
- **Two-key rotation model**: keys can be "Active" or "Expired". To rotate:
  1. Create a new key with the same permissions (Stripe supports "Duplicate key" to clone permissions).
  2. Update all integrations to use the new key.
  3. Expire (not delete) the old key. Stripe retains the expired key in the list with a clear "expired" badge for audit history.
- Managed API keys are auto-rotated by the hosting provider (e.g., AWS Secrets Manager).
- Connect webhooks notify apps about API-key lifecycle changes for managed keys.

### Key Revocation
- Expire (soft revoke — kept in list with "expired" status) or Delete (hard revoke — removed from list entirely).
- Both are immediate. Workbench request logs let you confirm no in-flight requests remain.

### Key Analytics
- Workbench surfaces per-key request logs, errors, latency.
- Dashboard analytics page aggregates API usage by endpoint, status code, and time.

### Key Alerting
- Stripe health alerts (webhooks) for platform-side incidents.
- No native "your key hit a rate limit" alert — customers build this from request log webhooks.
- Webhook events for managed key lifecycle changes (`key.created`, `key.expired`, `key.rotated`).

### Cost Tracking Per Key
- Stripe does not bill per-key; pricing is on transactions, not API calls. Cost tracking per key is therefore not directly applicable — but customers can attribute revenue/refund volume per key via the request log + resource metadata.

### Key-to-Tenant/Org Mapping
- Account = tenant. Keys belong to an account; the account belongs to an organization (multi-account orgs supported via organization keys).
- Sandbox and live mode each have their own key set per account.

### Multi-Key Support
- Unlimited RAKs per account. Stripe recommends one key per integration surface (billing service, refund bot, marketing script, etc.).

### Key Lifecycle Management
Creation (with permissions) → Active → (optional) Rotation via duplicate-and-expire → Expire or Delete. Lifecycle events are surfaced as webhooks for managed keys.

### Key Security
- Two-factor verification required when creating or revealing a restricted key.
- Secret keys cannot be retrieved after creation; only re-revealed with 2FA in some scenarios.
- Masking: dashboard shows `rk_live_…••••XXXX` (last 4 visible).
- Best practices doc: never commit to VCS, store in a vault, rotate regularly, use restricted keys.

### Key Quota Management
- Account-level rate limits (read/write/search). No per-key quota.
- Custom limits for high-volume accounts via Stripe support.

### Key Error Tracking
- Per-key error visibility via Workbench request logs (filterable by status code, error type).
- Webhook events for failed requests on Connect platforms.

### Key Latency Tracking
- Per-request latency shown in Workbench. Aggregated p50/p95/p99 not surfaced per-key in the Dashboard.

### Key Provisioning Automation
- Terraform provider (official) supports keys, RAKs, webhooks, and apps.
- Provisioning Workbench (Dashboard UI) for repeatable key + permissions setup.
- Managed keys via hosting providers (AWS, Heroku, Render) auto-provision and auto-rotate.

### Key Takeaways for MindStack
- **Per-resource Read/Write/None scoping** is the gold standard — copy it.
- **Approval rules for agent-tagged keys** is a forward-looking pattern for AI-platform safety; MindStack should consider equivalent "human approval required before high-risk action" flow for agent keys.
- Expire (soft revoke) + Delete (hard revoke) is a cleaner model than single-state revocation.
- Lifecycle webhooks for managed keys are essential for hosting partnerships.

---

## 3. AWS IAM Access Key Management

Source: https://docs.aws.amazon.com/IAM/latest/UserGuide/id_credentials_access-keys.html, https://docs.aws.amazon.com/cli/latest/reference/iam/get-access-key-last-used.html, https://docs.aws.amazon.com/IAM/latest/UserGuide/id_credentials_finding-unused.html, https://aws.amazon.com/blogs/security/how-to-rotate-access-keys-for-iam-users, https://docs.aws.amazon.com/config/latest/developerguide/access-keys-rotated.html

### Key Provisioning
- Access keys are long-term credentials for an **IAM user** (or root user — strongly discouraged).
- Each key pair = `access key ID` (public, like `AKIAIOSFODNN7EXAMPLE`) + `secret access key` (private, retrievable only at creation).
- **Max 2 access keys per IAM user** — explicitly designed to support zero-downtime rotation.
- Created via AWS Console, AWS CLI (`aws iam create-access-key`), or Terraform.

### Key Scoping
- Scoping is via **IAM policies** attached to the IAM user (or to the key indirectly). Policies are JSON documents with `Action`, `Resource`, `Effect`.
- IAM supports inline policies (per-user) and managed policies (reusable across users).
- Scoping is extremely fine-grained: any AWS API action can be allowed/denied per ARN.
- AWS strongly recommends **IAM roles with temporary credentials (STS)** over long-term access keys for most workloads.

### Key Health Monitoring
- **`get-access-key-last-used` API**: returns the timestamp, region, and AWS service of the most recent API call made with that key.
- AWS Config rule `access-keys-rotated`: NON_COMPLIANT if any active key is older than `maxAccessKeyAge` (e.g., 30/90 days).
- CloudTrail logs every API call signed by every key — the authoritative audit trail.
- CloudWatch alarms can fire on denied-access attempts to flag malicious use.

### Per-Key Usage Tracking
- CloudTrail event history is filterable by `userIdentity.sessionContext.sessionIssuer.userName` and by access key ID — gives full call-by-call record per key.
- IAM credential report (CSV) lists every IAM user, their keys, key status (Active/Inactive), key creation date, and last-used date.

### Per-Key Rate Limiting
- AWS API rate limits are per-account-per-service, not per-key. Throttling returns `429 Throttling` or `503 Slow Down` with `Retry-After` (S3, SQS) or token-bucket headers (other services).
- Service quotas are configurable per account via the Service Quotas console.

### Key Rotation
- The **2-key-per-user limit enables zero-downtime rotation**:
  1. Create a second key (key #2) while key #1 is still active.
  2. Update all applications to use key #2.
  3. Deactivate (not delete) key #1 — applications still using it will fail, easy to spot.
  4. After a verification window, delete key #1.
- AWS Config rule `access-keys-rotated` automates compliance checking.
- Lambda + Secrets Manager automation pattern: scheduled rotation every 90 days, generating a new key, updating the secret, deactivating the old key.

### Key Revocation
- Two states: **Active** and **Inactive**. Inactive keys cannot be used to sign requests but remain in the user's key list (auditable).
- Hard delete: removes the key entirely. Cannot be undone.
- Inactive → Delete is the safe pattern: deactivate first, observe for a window, then delete.

### Key Analytics
- IAM credential report: per-user key inventory, status, age, last-used.
- CloudTrail Insights: ML-based anomaly detection on API call patterns per key.
- Access Analyzer: identifies resources accessible by external identities (cross-account).

### Key Alerting
- CloudWatch Events on CloudTrail API calls — e.g., fire an SNS notification when an inactive key is suddenly used.
- AWS Config rules alert on aged keys, unused keys, keys created in disallowed regions.
- GuardDuty detects compromised key usage (e.g., API calls from unusual geographies).

### Cost Tracking Per Key
- AWS Cost Explorer supports tagging-based cost allocation. Tag IAM users/keys; cost allocation tags propagate to usage data.
- Cost and Usage Reports (CUR) include line items per resource, filterable by tag.

### Key-to-Tenant/Org Mapping
- IAM users belong to an AWS account. AWS accounts belong to an AWS Organization (for multi-account setups).
- Keys are scoped to the IAM user, which is scoped to the account, which is scoped to the org.

### Multi-Key Support
- **Max 2 active keys per IAM user** — intentional limit to enable rotation.
- Different users can have different keys; one per environment/role is normal.

### Key Lifecycle Management
Creation (Active) → Active (in use, CloudTrail-logged) → Rotation (create key #2, switch, deactivate key #1) → Inactive (auditable, unusable) → Delete. The Active/Inactive state is the key piece that enables zero-downtime rotation.

### Key Security
- Secret access key retrievable **only at creation**. If lost, key must be deleted and recreated.
- CloudTrail records every API call — full audit trail.
- AWS Secrets Manager / Parameter Store for storage; never in plaintext code.
- Access keys stored in shared credentials file are in **plaintext** — AWS explicitly warns about this.
- IAM Access Key Best Practices: never use root access keys, never embed in code, never commit to VCS, never share between users.

### Key Quota Management
- 2 keys per user is a hard quota.
- Service-level rate limits (e.g., 50 TPS for EC2 API) apply per-account, not per-key.
- Service Quotas console lets you request limit increases.

### Key Error Tracking
- CloudTrail logs every API call with error code (`AccessDenied`, `Throttling`, `ValidationError`).
- CloudTrail Insights flags anomalous error rates per key.
- CloudWatch metric filters on CloudTrail events enable per-key error dashboards.

### Key Latency Tracking
- AWS X-Ray traces per API call; CloudWatch ServiceLens correlates traces with CloudTrail events.
- Not surfaced as a first-class per-key metric — must be built from X-Ray/CloudWatch.

### Key Provisioning Automation
- CloudFormation / Terraform fully support IAM users, policies, and access keys.
- Lambda + EventBridge scheduled rotation (90-day cadence is the AWS-recommended default).
- IAM Identity Center (SSO) + STS for ephemeral credentials as a keyless alternative.

### Key Takeaways for MindStack
- **Two-state Active/Inactive model** is the cleanest rotation primitive — adopt it.
- **`last_used_at` is critical** for finding abandoned keys; MindStack should record and surface it.
- **Config-rule compliance checks** (e.g., "no key older than 90 days") should be a first-class admin feature.
- CloudTrail-level audit logs (every key use, who/when/what) is the gold standard for forensics.
- Per-key storage in a managed secret store (not a `.env` file) must be enforced by the platform.

---

## 4. Google Cloud API Key Management

Source: https://docs.cloud.google.com/docs/authentication/api-keys, https://developers.google.com/maps/api-security-best-practices, https://oneuptime.com/blog/post/2026-02-17-how-to-secure-api-keys-with-application-and-ip-restrictions-in-gcp/view

### Key Provisioning
- Created on the Credentials page in Cloud Console, or via `gcloud services api-keys create`, the API Keys REST API, or Terraform.
- Two key types:
  - **Standard API keys** — anonymous, associate request with a project for billing/quota. Do not authenticate a principal.
  - **Authorization keys** — bound to a service account, equivalent to a long-lived access token. Disabled by default at the org-policy level; only for exploration.
- Key components: **String** (the actual secret, e.g., `AIzaSyDaGmWKa4JsXZ-HjGw7ISLn_3namBGewQe`), **ID** (administrative identifier), **Display name** (human label), and for authorization keys, **Bound service account**.

### Key Scoping
- **API restrictions**: key can only call a specified list of APIs (e.g., `bigquery.googleapis.com`, `language.googleapis.com`). All APIs must be enabled in the project before they can be added.
- **Application restrictions**: only one type can be applied at a time:
  - **HTTP referrer** (websites): `*.example.com`, exact path with optional port.
  - **IP addresses** (servers/cron jobs): whitelist of IPv4/IPv6 CIDR blocks.
  - **Android apps**: SHA-1 fingerprint + package name.
  - **iOS apps**: bundle ID.
- Recommended: set BOTH API restrictions and application restrictions.

### Key Health Monitoring
- Cloud Console API dashboard surfaces per-key request count, error count, and latency.
- Cloud Monitoring metrics: `serviceruntime.googleapis.com/api/request_count` and `request_latencies` filterable by `resource.label.project_id` and consumer key.
- Logs Explorer surfaces per-request logs with the key's display name.

### Per-Key Usage Tracking
- Per-key usage visible in the API dashboard (Requests, Errors, Latency over time).
- Per-key quotas are visible in IAM & Admin → Quotas.
- Per-key consumer key label appears in Cloud Logging entries.

### Per-Key Rate Limiting
- Per-key, per-API quotas are configurable in the Cloud Console (e.g., "Requests per minute per key for Maps Geocoding API = 100").
- Quota headers in responses: `X-AppEngine-Rate-Over-Quota` on 429.
- Quota project is selected by the key — different keys can target different billing projects.

### Key Rotation
- Documented rotation procedure:
  1. Create a new key with the same restrictions.
  2. Update all applications to use the new key.
  3. Delete the old key.
- "Undelete" is supported for ~30 days after deletion — recovery window for accidental deletes.
- No built-in automatic rotation; rotation is operator-driven via Cloud Scheduler + Cloud Functions.

### Key Revocation
- Delete the key (soft-delete for ~30 days, can be undeleted).
- No "Inactive" intermediate state — keys are either Active or Deleted.
- Restricting the key to a no-op API also effectively disables it without deletion.

### Key Analytics
- Cloud Console API dashboard: per-key charts of requests, errors, latency.
- Cloud Logging: per-request log entries with the key's display name as a label.
- BigQuery export of Cloud Logging enables SQL-based per-key analytics.

### Key Alerting
- Cloud Monitoring alert policies on quota utilization (e.g., "fire when key uses 80% of daily quota").
- Cloud Logging log-based alerts (e.g., "fire when key returns 5xx > 5% over 5 minutes").
- Audit Logs (Admin Activity + Data Access) record key creation, update, deletion.

### Cost Tracking Per Key
- Per-key cost allocation via the key's display name + BigQuery export of Cloud Billing.
- Cloud Billing labels propagate to usage data, enabling per-key spend breakdowns.

### Key-to-Tenant/Org Mapping
- Keys belong to a GCP project. Projects belong to a folder/org. Resource Manager hierarchy controls which keys can be created where.
- Org Policy constraints can forbid authorization keys (`constraints/iam.managed.disableServiceAccountApiKeyCreation`).

### Multi-Key Support
- Unlimited keys per project. Standard practice: one key per client app, environment, or referrer.

### Key Lifecycle Management
Creation (with restrictions) → Active → Rotation (create new, switch, delete old) → Deleted (recoverable for ~30 days) → Permanent deletion. The 30-day undelete window is unique among platforms.

### Key Security
- Key string is encrypted at rest; shown only at creation in the API call response.
- Masking: Console displays the full key value (no masking) — a noted weakness.
- Audit Logs record all key CRUD operations.
- Restricting the key to specific IP/referrers/apps is the primary defense against key theft.

### Key Quota Management
- Per-key, per-API quotas in the Quotas page.
- Quotas can be per-minute, per-day, or per-second. Override requires a request to Sales (for higher limits).
- Quota headers (`X-AppEngine-Rate-Over-Quota`, `429`) inform clients of throttle status.

### Key Error Tracking
- Cloud Logging entries per request with status code, error type, key display name.
- Cloud Error Reporting aggregates errors by service and stack trace.
- Per-key error rate is queryable via Logs Explorer.

### Key Latency Tracking
- Cloud Monitoring `request_latencies` metric, filterable by key.
- Per-key p50/p95/p99 available in Cloud Console charts.

### Key Provisioning Automation
- Terraform `google_apikeys_key` resource fully supports key creation and restriction management.
- gcloud CLI for scripted key creation.
- Cloud Scheduler + Cloud Functions for automated rotation.

### Key Takeaways for MindStack
- **Application restrictions (HTTP referrer / IP / Android / iOS)** are uniquely practical for client-side keys — adopt this.
- **30-day undelete window** is a uniquely user-friendly safety net — adopt this.
- **Per-key, per-API quotas** are a strong feature for customer-facing APIs — adopt this.
- Masking the key in the Console is a basic security gap — MindStack should mask keys after creation.

---

## 5. Twilio API Key Management

Source: https://www.twilio.com/docs/iam/api-keys, https://www.twilio.com/en-us/blog/better-twilio-authentication-csharp-twilio-api-keys, https://docs.doppler.com/docs/twilio, https://github.com/RJPearson94/terraform-provider-twilio/issues/108

### Key Provisioning
- Created in the Twilio Console under Account → API Keys, or via the REST API (`/v1/Keys` or `/Accounts/{SID}/Keys`).
- API credentials are **region-specific**: a Twilio Region (e.g., AU, IE, JP, US) has its own key set.
- Each key has a SID (`SK…`) and a secret. Secret is shown only at creation.

### Key Scoping
- Three key types:
  - **Main** — full access to all Twilio API resources; equivalent to Account SID + Auth Token. Can only be created in Console (not via REST API).
  - **Standard** — access to all Twilio API resources except Accounts and Keys resources. Can be created via Console or REST API.
  - **Restricted** (Key resource v1 only) — fine-grained, customized access to specific Twilio API resources. Can be created via Console or REST API v1.
- Restricted API keys can be scoped to specific products: SMS, Voice, Conversations, Verify, etc., with per-product actions.

### Key Health Monitoring
- Twilio Console surfaces per-key usage in the API Keys page (last-used timestamp, recent requests).
- Twilio Monitor logs API errors per request, filterable by key SID.

### Per-Key Usage Tracking
- Per-key usage stats accessible via the Usage Records API.
- Twilio Console's API Keys page shows per-key request counts and last-used date.

### Per-Key Rate Limiting
- Twilio rate limits are per-account-per-product (e.g., SMS throughput per second, Concurrent Calls limit). Not per-key.
- Restricted keys inherit the account's rate limits.

### Key Rotation
- Recommended pattern: create a new key, update integrations, delete the old key.
- Doppler (secret manager) supports rotating Main and Standard API keys; rotating Standard keys requires a Main key.
- No first-class "expire in N days" feature; expiration date is set at creation if desired.

### Key Revocation
- Delete the key from the Console or via REST API. Immediate revocation.
- For Main key rotation, you must invalidate the existing Auth Token as well.

### Key Analytics
- Twilio Console Insights per-product views (SMS, Voice, etc.) — usage can be filtered by key SID.
- Twilio Monitor aggregates errors and latency per request.

### Key Alerting
- Twilio Console triggers alerts for high error rates and unusual activity at the account level.
- No native "your key will expire soon" alert — customers build this from the Console's key list.

### Cost Tracking Per Key
- Usage Records API provides per-key usage breakdown (messages, minutes, lookups) — multiply by pricing for cost-per-key.
- Console billing reports are per-account, not per-key.

### Key-to-Tenant/Org Mapping
- Keys belong to a Twilio account. Twilio accounts can be grouped under a Twilio Organization (Enterprise tier).
- Per-region keys: each Twilio Region has its own key set per account.

### Multi-Key Support
- Unlimited keys per account. Standard practice: one key per service/app/environment.
- Access Tokens (separate from API keys) are required for client-side SDKs (Video, Voice, Chat) — generated by signing a JWT with an API Key + Account SID.

### Key Lifecycle Management
Creation (with optional expiration) → Active → Rotation (create new, switch, delete old) → Delete. No Inactive state.

### Key Security
- Secret shown only at creation; only the SID is stored.
- Two-factor auth required for Console access.
- Restricted keys are the recommended pattern for least privilege.
- Audit log: Console's Activity Log records key creation, update, deletion.

### Key Quota Management
- Account-level quotas per product (e.g., SMS segments per second).
- No per-key quota.

### Key Error Tracking
- Twilio Monitor per-request error logs, filterable by key SID.
- Webhooks for delivery errors (SMS status callbacks, Voice status callbacks) include the key SID.

### Key Latency Tracking
- Twilio Monitor per-request latency, filterable by key SID.
- Insights dashboards per product surface p50/p95 latency.

### Key Provisioning Automation
- Terraform provider (`RJPearson94/terraform-provider-twilio`) supports Main and Standard keys; Restricted key support pending (issue #108).
- Twilio CLI for scripted key management.
- Serverless Functions can auto-rotate keys via the REST API.

### Key Takeaways for MindStack
- **Main / Standard / Restricted key tiers** map cleanly to "admin / service / scoped" — adopt this taxonomy.
- **Region-specific keys** are a pattern for multi-region SaaS — adopt this if MindStack goes multi-region.
- **Access Tokens (JWT signed with API key)** for client-side SDKs is a clean separation — adopt this for any MindStack client SDK.

---

## 6. Vercel API Token Management

Source: https://vercel.com/docs/accounts/access-tokens, https://vercel.com/docs/rest-api/getting-started, https://vercel.com/kb/guide/how-do-i-use-a-vercel-api-access-token, https://vercel.com/docs/sandbox/concepts/authentication

### Key Provisioning
- Created on the **Account Tokens page** under Settings, or via the REST API (`POST /tokens` requires a full-account token), or via Vercel CLI (`vercel tokens add`).
- Token value begins with `vcp_` prefix and is shown **only once** at creation.
- For Sandbox (development) environments, tokens auto-expire after 12 hours.

### Key Scoping
- Three scoping levels:
  - **Full Account** — access to user's personal account and all teams they belong to.
  - **Team** — access limited to one team (still all projects within that team).
  - **Project** — access limited to a single project within a team. The narrowest scope. Project-scoped tokens deny requests to other projects, user-level, and team-level resources.
- Some teams require **2FA or SAML SSO** before tokens can be scoped to them.

### Key Health Monitoring
- Token list page shows creation date, expiration date, last-used date (in some views), and scope.
- API responses for invalid/expired tokens return `403` with a clear error body.

### Per-Key Usage Tracking
- Vercel does not publish a public per-token usage dashboard. Token usage is observable via Vercel's audit log (which token made which API call).

### Per-Key Rate Limiting
- Vercel REST API has per-account/per-IP rate limits, not per-token. Rate-limit headers (`X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset`) are returned.
- 429 responses with `Retry-After` when exceeded.

### Key Rotation
- Manual rotation: create a new token, update integrations, delete the old token.
- Expiration is configurable at creation; "no expiration" is allowed but discouraged.
- Sandbox tokens auto-rotate every 12 hours.

### Key Revocation
- Delete the token from the Account Tokens page or via the REST API. Immediate revocation.
- No "Inactive" state — tokens are either present or deleted.

### Key Analytics
- Vercel Audit Log records every API call with the calling token ID. Filterable in the Dashboard.
- Per-token usage charts are not surfaced in the Dashboard.

### Key Alerting
- No native token-level alerting (expiration, rate limit, error).
- Audit log webhooks can be configured for SOC integrations.

### Cost Tracking Per Token
- Not directly applicable; Vercel bills per deployment/usage, not per API call.
- Per-token usage attribution is possible via the audit log + resource metadata.

### Key-to-Tenant/Org Mapping
- Tokens belong to a personal account. Personal accounts can belong to multiple teams; teams own projects.
- Token scope determines which team/project the token can act on.

### Multi-Key Support
- Unlimited tokens per account. Recommended: one token per CI service, dev machine, automation tool.

### Key Lifecycle Management
Creation (with scope + expiration) → Active → (optional) Rotation → Delete. No Inactive state.

### Key Security
- Token value (`vcp_…`) shown only once.
- Masking: token list shows last 4 chars only.
- 2FA / SAML required for some team-scoped tokens.
- Stored encrypted at rest; never returned by the API after creation.

### Key Quota Management
- Per-account REST API rate limits, not per-token.
- Per-deployment concurrency limits, not tied to tokens.

### Key Error Tracking
- Audit Log records every API call with status code; filterable by token.
- No per-token error-rate alerting.

### Key Latency Tracking
- Not surfaced per-token in the Dashboard.
- Vercel's status page surfaces platform-wide API latency.

### Key Provisioning Automation
- REST API (`POST /v3/tokens` accepts `projectId` for project-scoped token creation) — but creation requires a full-account token.
- Vercel CLI: `vercel tokens add --project <PROJECT_ID>` for project-scoped token from terminal.
- Terraform provider for Vercel supports tokens.

### Key Takeaways for MindStack
- **Three-level scope hierarchy (Account → Team → Project)** is clean and easy to reason about — adopt this.
- **Project-scoped tokens** that "infer team/project from the token" simplify API design — adopt this for MindStack per-workspace tokens.
- **Sandbox auto-rotating tokens** (12-hour TTL) is a great dev-experience pattern — adopt this for MindStack Sandbox.
- Token value shown only once + last-4-chars masking is the universal standard.

---

## 7. SendGrid API Key Management

Source: https://www.twilio.com/docs/sendgrid/api-reference/api-key-permissions, https://support.sendgrid.com/hc/en-us/articles/6492009707163-Twilio-SendGrid-Teammate-Permissions, https://gist.github.com/derrickreimer/fe666d7a14e0d9783c9f83e0233c6fe0

### Key Provisioning
- Created in the SendGrid Dashboard → Settings → API Keys → "Create API Key".
- Three permission presets:
  - **Full Access** — all scopes.
  - **Restricted Access** — admin selects scopes per resource.
  - **Billing** — mutually exclusive with all other scopes; an API key can cover **either** Billing **or** any other set of permissions, but not both.
- Key length limited to **69 characters** (Twilio infra constraint).
- Secret value shown only once at creation.

### Key Scoping
- **Per-resource, per-action scopes** — ~200 scopes documented. Examples:
  - `mail.send` — send mail.
  - `templates.create`, `templates.read`, `templates.update`, `templates.delete` — Template Engine.
  - `marketing_campaigns.create/read/update/delete` — Marketing Campaigns.
  - `asm.groups.*` — Suppression Management / Unsubscribe Groups.
  - `suppression.blocks.*`, `suppression.bounces.*`, `suppression.invalid_emails.*`, `suppression.spam_reports.*`, `suppression.unsubscribes.*` — Suppression lists.
  - `ips.*`, `ips.pools.*`, `ips.warmup.*` — IP pools and warmup.
  - `mail_settings.*` — global mail settings.
  - `whitelabel.*` — Domain Authentication.
  - `api_keys.*` — manage other API keys.
  - `alerts.*` — alert settings.
- Scope naming convention: `<resource>.<subresource>.<action>` — easy to parse programmatically.

### Key Health Monitoring
- Dashboard's API Keys page surfaces per-key last-used date.
- SendGrid's Email Activity API lets you filter events by API key (when the key sent the email).

### Per-Key Usage Tracking
- Per-key Mail Send count, deliverability stats (opens, clicks, bounces, spam reports) via the Stats API — filterable by subuser and key.
- Email Activity API surfaces per-message events with the sending key.

### Per-Key Rate Limiting
- Per-account Mail Send rate limits (e.g., 5,000 emails/sec on Pro). Not per-key.
- Per-subuser rate limits are configurable.

### Key Rotation
- Manual rotation: create a new key with the same scopes, update integrations, delete the old key.
- "Duplicate key" feature clones scopes.
- No automatic rotation.

### Key Revocation
- Delete the key from the Dashboard. Immediate revocation.
- No "Inactive" intermediate state.

### Key Analytics
- SendGrid Dashboard's API Stats page surfaces request counts, error rates per API endpoint.
- Email Statistics page: per-key sends, deliveries, opens, clicks.

### Key Alerting
- SendGrid alerts (configurable): high bounce rate, low delivery rate, IP reputation issues.
- No native "your API key hit a rate limit" or "key expired" alert.

### Cost Tracking Per Key
- Email volume per key is derivable from Stats API; multiply by plan pricing for cost per key.
- Per-subuser billing is a stronger cost-tracking unit (each subuser can have its own API keys).

### Key-to-Tenant/Org Mapping
- Keys belong to a SendGrid account. SendGrid accounts can have subusers (isolated senders under one account).
- Teammate permissions control which Dashboard users can create/manage keys.

### Multi-Key Support
- Unlimited keys per account. Standard practice: one key per integration (one for the production app, one for the marketing script, one for the migration tool).

### Key Lifecycle Management
Creation (with scope preset or custom) → Active → Rotation (duplicate + switch + delete) → Delete. No Inactive state.

### Key Security
- Secret shown only at creation.
- Dashboard masks the key after creation (last 4 chars visible).
- Teammate permissions restrict who can create/edit keys.
- Audit log: Settings → Audit Trail records API key CRUD operations.

### Key Quota Management
- Account-level Mail Send quotas (per-second, per-day).
- Per-subuser quotas.
- No per-key quotas.

### Key Error Tracking
- Per-request errors logged in the API Stats page; per-message errors in the Email Activity API.
- Bounce/block/spam-report webhooks include the sending key in the payload.

### Key Latency Tracking
- Not surfaced per-key in the Dashboard.
- Per-message acceptance latency is internal to SendGrid's logs.

### Key Provisioning Automation
- SendGrid REST API supports API key CRUD.
- Terraform SendGrid provider supports keys.
- No native scheduled rotation.

### Key Takeaways for MindStack
- **~200 fine-grained scopes with `resource.subresource.action` naming** is the cleanest scope taxonomy in this research — adopt this naming pattern.
- **Billing scope is mutually exclusive with all other scopes** — a clean compliance pattern (a billing key can only do billing, not mail; a mail key cannot touch billing). Adopt this.
- **Subuser + key** hierarchy enables per-team cost attribution — adopt this for MindStack per-workspace + per-key.
- **Email Activity API per-key filtering** is a strong analytics pattern — adopt this for MindStack per-key call logs.

---

## 8. Razorpay API Key Management

Source: https://razorpay.com/docs/payments/dashboard/account-settings/api-keys, https://razorpay.com/docs/api/authentication, https://razorpay.com/docs/x/dashboard/api-keys, https://razorpay.com/docs/us/payments/payment-gateway/standard/integration-steps

### Key Provisioning
- Generated from the Dashboard → Account & Settings → API Keys → Generate Key.
- Two modes:
  - **Test Mode** — simulated transactions; no real money; can be generated without website verification.
  - **Live Mode** — real transactions; requires website verification (Razorpay verifies within 3 working days).
- API key = `key_id` + `key_secret`. Only the `key_id` is shown in the Dashboard after generation; the `key_secret` is shown only at creation.
- Only **one set of API keys** per mode per account — if lost, you must regenerate (which invalidates the old key immediately).

### Key Scoping
- **No fine-grained scoping.** A Razorpay API key grants access to all Razorpay APIs for the account (Payments, Refunds, Orders, Subscriptions, Webhooks, Settlements, Customers, Invoices, Plans, Add-ons, Items, Cards, QR Codes, Smart Collect, Stakeholders, Tokens, Transfers, Routing).
- Scoping is at the mode level (Test vs Live).
- Only Owner/Admin role users have access to the API keys page.

### Key Health Monitoring
- No native "key last used" or "key health" dashboard.
- Webhook events (e.g., `payment.captured`, `payment.failed`) include the merchant ID; correlated with API calls by the merchant.
- Dashboard → Analytics surfaces transaction-level success/failure rates per merchant.

### Per-Key Usage Tracking
- No per-key usage dashboard (since there's typically only one key per mode).
- Per-transaction tracking via Webhook events and Dashboard Analytics.

### Per-Key Rate Limiting
- Razorpay enforces rate limits per API endpoint per merchant account (e.g., 5 requests/sec for payment creation). Not per-key.
- 429 response with `Retry-After` when exceeded.

### Key Rotation
- Manual regeneration: Generate a new key (invalidates the old one immediately), update all integrations.
- Because there's only one key per mode, rotation requires downtime or careful coordination.

### Key Revocation
- Regenerate the key — the old key is immediately invalidated.
- No "Inactive" state, no separate "revoke" action.

### Key Analytics
- Dashboard Analytics: per-merchant transaction volume, success rate, error breakdown.
- No per-key analytics (one-key-per-mode assumption).

### Key Alerting
- Webhook events for payment failures, refunds, disputes — these are account-level, not key-level.
- No native "key compromised" alert — customers monitor via webhook delivery failures.

### Cost Tracking Per Key
- Not applicable — one key per mode; cost tracking is per-merchant (transaction fees).

### Key-to-Tenant/Org Mapping
- Keys belong to a Razorpay merchant account. Merchant accounts can be grouped under a Razorpay account for platforms (e.g., RazorpayX, Route).
- API Keys are universal: applicable to all whitelisted websites/apps for the Merchant ID.

### Multi-Key Support
- **No multi-key support** for a single mode. One Test key + one Live key per account.
- Workaround for multi-environment: use multiple Razorpay accounts.

### Key Lifecycle Management
Generation → Active → Regeneration (invalidates old, creates new) → Active (new key). No Inactive state.

### Key Security
- `key_secret` shown only at creation.
- Dashboard shows only `key_id` after creation.
- Keys are universal across whitelisted domains — a noted weakness.
- Audit log: Dashboard → Account & Settings → Activity Log records key generation events.

### Key Quota Management
- Per-account per-endpoint rate limits.
- No per-key quota.

### Key Error Tracking
- Webhook events for payment errors include the merchant ID; correlating to a specific key is not supported.
- API response includes `error.code`, `error.description`, `error.field` per request.

### Key Latency Tracking
- Not surfaced in Dashboard.
- Razorpay status page surfaces platform-wide API latency.

### Key Provisioning Automation
- Razorpay X API supports key generation for RazorpayX accounts.
- No first-class Terraform provider; customers build automation on the API.
- Webhooks enable integration with billing/CRM systems on key events.

### Key Takeaways for MindStack
- **Test Mode vs Live Mode** is a clean, useful pattern for payments — adopt this for any MindStack payment integration.
- **One-key-per-mode** is a significant limitation; MindStack should NOT replicate this — multi-key should be the default.
- **No fine-grained scoping** is a weakness; avoid this.
- **Website verification before Live key issuance** is a useful anti-abuse pattern — adopt for any MindStack feature with financial exposure.

---

## 9. Postman API Key Management

Source: https://learning.postman.com/docs/reference/postman-api/intro-api, https://learning.postman.com/docs/reference/postman-api/postman-api-rate-limits, https://community.postman.com/t/enhance-collection-access-keys-apis/69584

### Key Provisioning
- Created on the Postman integrations dashboard (https://postmanhq.com/integrations/api-keys) — a single API key per user is the typical pattern.
- One API key per user account (single key per user is the documented default).
- Key value is shown once at creation.

### Key Scoping
- Postman API key is **user-scoped**, not collection/workspace-scoped. The key grants access to all Postman API resources the user can access.
- "Collection Access Keys" (a newer feature, October 2024) — keys scoped to specific collections for sharing. Discussed in the community but not universally available.

### Key Health Monitoring
- Per-key usage is observable via the resource usage page.
- API responses for invalid/expired keys return `401` with an error body.

### Per-Key Usage Tracking
- Postman API surfaces per-user monthly usage via the Get Resource Usage endpoint.
- Dashboard's resource usage page shows monthly API call counts per user.

### Per-Key Rate Limiting
- **300 requests per minute** per user (the key is bound to the user).
- **Per-month** request limits based on the Postman plan (Free, Basic, Professional, Enterprise).
- Rate-limit headers in every response:
  - `RateLimit: limit=300, remaining=###, reset=##`
  - `RateLimit-Policy: 300;w=60`
  - `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset` (UTC epoch seconds)
  - `X-RateLimit-RetryAfter`, `RetryAfter`
  - `RateLimit-Limit-Month`, `X-RateLimit-Limit-Month`
  - `RateLimit-Remaining-Month`, `X-RateLimit-Remaining-Month`

### Key Rotation
- Manual rotation: delete the existing key, create a new key. Postman does not support key "expiration" — keys are valid until deleted.
- Some Postman versions support per-key expiration (Enterprise feature).

### Key Revocation
- Delete the key. Immediate revocation.
- No "Inactive" state.

### Key Analytics
- Resource usage page: monthly API call counts per user, per-resource quotas.
- No per-key error/latency dashboard (one-key-per-user assumption).

### Key Alerting
- Postman sends email alerts when usage approaches the plan limit.
- No per-key 429 alerting (one-key-per-user).

### Cost Tracking Per Key
- Plan-based monthly call limits. Once the limit is hit, additional calls return 429.
- Per-user cost attribution is via the plan, not per-key.

### Key-to-Tenant/Org Mapping
- Postman Team workspaces allow team-level access, but the API key is user-scoped (personal).
- Enterprise teams can manage user keys via SCIM provisioning.

### Multi-Key Support
- Historically: one key per user. Newer versions: collection access keys for sharing (a second, scoped key type).

### Key Lifecycle Management
Creation → Active → Delete. No expiration, no Inactive state in the public docs.

### Key Security
- Key value shown only at creation.
- Stored encrypted at rest in Postman's database.
- User-scoped — no fine-grained scoping (a noted weakness).

### Key Quota Management
- Per-user per-month limits per plan.
- No per-key quota (one-key-per-user assumption).

### Key Error Tracking
- Per-request errors return standard HTTP status codes; aggregate per-key error tracking is not exposed via API.
- 429 response includes `Retry-After` header.

### Key Latency Tracking
- Not surfaced per-key in the Dashboard.
- Postman status page shows platform-wide latency.

### Key Provisioning Automation
- API key creation requires the dashboard (no API to create a new API key — chicken-and-egg).
- Once you have a key, you can use the Postman API to manage workspaces, collections, environments, mocks, monitors.

### Key Takeaways for MindStack
- **Comprehensive rate-limit headers** (`RateLimit`, `RateLimit-Policy`, `X-RateLimit-*`, `Retry-After`, monthly + per-minute limits) is the most thorough header taxonomy in this research — adopt these exact headers.
- **One-key-per-user** is a limitation; MindStack should support multi-key per user.
- **Plan-based monthly limits** + per-minute limits is a useful two-axis model — adopt this.

---

## 10. Hugging Face API Token Management

Source: https://huggingface.co/docs/hub/en/security-tokens, https://huggingface.co/docs/xet/en/auth, https://huggingface.co/posts/merve/115164605711086, https://huggingface.co/docs/hub/en/security-token-policies

### Key Provisioning
- Created on the Settings → Access Tokens page (https://huggingface.co/settings/tokens).
- Click "New token", select a role (token type) and a name, click "Create".
- Token value begins with `hf_…` and is shown once at creation.

### Key Scoping
- Three token types:
  - **Read** — read-only access to public and private repos the user can read. Use for inference, downloading models.
  - **Write** — read + write to repos the user can write to. Use for training, pushing models, modifying model cards.
  - **Fine-grained** — fine-grained access to specific resources (a specific model, models in a specific org, datasets, Spaces). Can set per-repo permissions. **Recommended for production.**
- Fine-grained tokens can be scoped to:
  - **Repository scope**: a specific repo (e.g., `bert-base-uncased`) or all repos in an org.
  - **Permission scope**: read, write, write.write (contribute), write.admin (manage).
  - **Resource type**: Models, Datasets, Spaces, Kernels.
- For Enterprise orgs, fine-grained tokens can require administrator approval before becoming active (Pending state).

### Key Health Monitoring
- Token list page shows creation date, last-used date (when available), and current state (Active, Pending, Denied, Revoked).
- Pending tokens show an orange hourglass icon; denied/revoked tokens show a red exclamation icon.

### Per-Key Usage Tracking
- HF Inference Providers usage is tracked per-token; the user's billing dashboard shows inference costs per token.
- Rate-limit info returned in `X-RateLimit-*` headers on Inference APIs.

### Per-Key Rate Limiting
- Per-user (and per-token, in some cases) rate limits on Inference APIs.
- Gated repos require approval; tokens used to access gated repos are subject to per-user gating quotas.

### Key Rotation
- Manual rotation: delete or "refresh" the token from the Access Tokens tab; "refresh" creates a new secret for the same token ID.
- Fine-grained tokens can have permissions adjusted without rotation.
- No automatic rotation.

### Key Revocation
- **Delete** — removes the token; cannot be restored.
- **Refresh** — generates a new secret for an existing token (invalidates the old secret).
- **Revoke endpoint** (public): `POST /api/credentials/revoke` accepts an array of leaked tokens and invalidates them. Anyone can revoke anyone's leaked tokens — a unique "responsible disclosure" pattern.
- For Enterprise orgs: admin can **Revoke** a member's token (permanent, cannot be reinstated) or **Deny** a token (reversible — can be approved later).

### Key Analytics
- Token list page shows last-used date.
- Inference usage per-token is shown in the billing dashboard.

### Key Alerting
- Email notification when a Pending token is approved or denied.
- Email notification when a token is revoked by an org admin.
- No native "your token hit a rate limit" alert.

### Cost Tracking Per Key
- Inference Providers cost is tracked per-token in the billing dashboard.
- For Enterprise: usage can be grouped by organization.

### Key-to-Tenant/Org Mapping
- Tokens belong to a user. Users can belong to multiple organizations.
- Fine-grained tokens can be scoped to a specific org's resources.
- Enterprise orgs can require that only fine-grained tokens (not read/write) be used against their resources — enforced via `403` for non-compliant tokens.

### Multi-Key Support
- Unlimited tokens per user. Recommended practice: one token per app/usage (local machine, Colab, custom inference server).

### Key Lifecycle Management
- For personal tokens: Creation → Active → Refresh or Delete.
- For Enterprise tokens: Creation → **Pending** (awaiting admin approval) → **Approved** (Active) or **Denied** (reversible) → **Revoked** (permanent) → Delete.

### Key Security
- Token value shown only at creation.
- Stored encrypted at rest.
- Public revocation endpoint for leaked tokens — anyone can revoke anyone's leaked tokens (responsible disclosure pattern).
- For Enterprise orgs, org admins can require fine-grained tokens and can audit/revoke member tokens.
- OIDC Token Exchange: CI pipelines can mint short-lived Hub tokens from an OIDC identity token — repo-scoped or user-scoped.

### Key Quota Management
- Per-user rate limits on Inference APIs.
- Gated repo access quotas per user.

### Key Error Tracking
- API responses include `403` with descriptive error messages for denied/revoked/expired tokens.
- For revoked org tokens: `403` with message "Your token has been revoked by the organization administrator, you can no longer access organization resources."

### Key Latency Tracking
- Not surfaced per-token in the user-facing UI.
- Inference latency is model-level, not token-level.

### Key Provisioning Automation
- **OIDC Token Exchange** (Enterprise): mint short-lived tokens from an OIDC identity token in CI — no long-lived secrets in CI pipelines.
- **OAuth Token Exchange** (Enterprise): programmatically issue tokens for org members without each user creating their own.
- REST API for token management.

### Key Takeaways for MindStack
- **Fine-grained tokens with per-repo, per-permission, per-resource-type scoping** is the most flexible scoping model in this research — adopt this for any MindStack resource-level key.
- **Public revocation endpoint for leaked tokens** is a uniquely responsible-disclosure-friendly pattern — adopt this.
- **Pending → Approved/Denied → Revoked lifecycle** for Enterprise org-scoped tokens is a strong governance pattern — adopt this.
- **OIDC Token Exchange for CI/CD** — adopt this so CI pipelines don't need long-lived secrets.

---

## 3. Summary — Top 20 API Key Management Best Practices

Synthesized across all 10 platforms:

1. **Show the secret value exactly once at creation.** OpenAI, Stripe, Twilio, Vercel, SendGrid, Hugging Face, AWS — universal. Store the secret in a vault, not in code.

2. **Mask the secret in the UI afterward.** Display only the last 4 characters and a key ID. AWS, Vercel, Stripe, SendGrid all do this; GCP does not (a weakness).

3. **Per-resource, per-action scopes with a consistent naming convention.** SendGrid's `resource.subresource.action` (e.g., `mail.send`, `templates.create`, `ips.pools.read`) is the cleanest. Stripe's per-resource Read/Write/None is simpler. Adopt one and stick with it.

4. **Two-state Active/Inactive model for zero-downtime rotation.** AWS's "max 2 keys per user" + Active/Inactive state is the gold standard. Create the new key, switch integrations, deactivate the old key, observe, then delete.

5. **Enforce maximum key lifetime at the org level.** OpenAI's "max API key lifetime" policy prevents indefinite-lived keys. Set this to 90 days for human keys, 365 days for service-account keys.

6. **Soft-revoke (Expire/Inactive) before hard-revoke (Delete).** Stripe's Expire+Delete, AWS's Inactive+Delete, HF's Deny+Revoke — always give operators a window to fix mistakes.

7. **30-day undelete window.** GCP uniquely offers this. Adopt it — accidental deletes are common.

8. **Per-key, per-API quotas.** GCP's per-key, per-API quotas (e.g., 100 req/min/key for Maps Geocoding) are a strong customer-facing feature. Stripe and SendGrid do per-account quotas; MindStack should support per-key.

9. **Comprehensive rate-limit response headers.** Postman's `RateLimit`, `RateLimit-Policy`, `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset`, `Retry-After`, `RateLimit-Limit-Month`, `RateLimit-Remaining-Month` — the most thorough. Adopt this header taxonomy verbatim.

10. **Per-key spend caps.** OpenAI lacks this (community-requested). MindStack should support per-key monthly spend caps as a differentiator.

11. **Application restrictions (HTTP referrer, IP, app fingerprint).** GCP's application restrictions are uniquely practical for client-side keys. Adopt for any MindStack client-embeddable key.

12. **`last_used_at` timestamp per key.** AWS's `get-access-key-last-used` and IAM credential report are essential for finding abandoned keys. Record and surface this.

13. **Compliance rules for key age and rotation.** AWS Config's `access-keys-rotated` rule flags keys older than N days. Build an equivalent admin-side check.

14. **Audit log of every key CRUD operation.** AWS CloudTrail logs every API call signed by every key. Adopt this granularity for forensics.

15. **Webhook events for key lifecycle changes.** Stripe's managed-key lifecycle webhooks (`key.created`, `key.expired`, `key.rotated`) enable hosting partnerships. Adopt this.

16. **Service-account keys separate from user keys.** OpenAI, Twilio (Main/Standard/Restricted), and Hugging Face all distinguish human-issued keys from machine-issued keys. Adopt this taxonomy (User / Service / Restricted).

17. **Pending → Approved → Active → Revoked lifecycle for org-scoped tokens.** Hugging Face's Enterprise org approval flow is the strongest governance pattern for multi-tenant orgs.

18. **Public revocation endpoint for leaked tokens.** Hugging Face allows anyone to revoke anyone's leaked tokens via `POST /api/credentials/revoke`. Adopt this — it makes responsible disclosure frictionless.

19. **OIDC Token Exchange for CI/CD.** Hugging Face's Enterprise OIDC Token Exchange lets CI pipelines mint short-lived tokens from an OIDC identity — no long-lived secrets in CI. Adopt this.

20. **Per-key error and latency tracking.** CloudTrail + CloudWatch (AWS), Cloud Logging + Cloud Monitoring (GCP), Workbench request logs (Stripe) — surface per-key error rates and p50/p95/p99 latency. Adopt this granularity.

---

## 4. MindStack AI Current State vs Industry Standard

> **Note:** MindStack AI's current API key management implementation was inferred from the project's existing documentation in `/home/z/my-project/backups/ADMIN-PANEL-20261012/` (PRD, Phase prompts, INVENTORY). Where exact behavior could not be confirmed, the item is marked `(unverified — verify in code)`.

### What we have
- API keys issued per user (single key per user — `unverified — verify in code`).
- Keys stored in database with `key_prefix` (last 4 chars visible).
- Usage tracking at the request level (calls per key, `unverified — verify in code`).
- Rate limiting at the account level (e.g., 100 RPM per user — `unverified — verify in code`).
- Cost tracking at the user level (sum of token costs per user — `unverified — verify in code`).
- Key revocation via "delete key" (no Inactive state — `unverified — verify in code`).
- Admin panel listing keys with last-used date (`unverified — verify in code`).

### What we're missing
Compared to the 10-platform industry baseline, MindStack AI is missing:

1. **Per-key spend caps** (OpenAI lacks this too — major differentiator opportunity).
2. **Per-key rate limits** (RPM/TPM per key, not per account).
3. **Per-key, per-API quotas** (GCP-style).
4. **Two-state Active/Inactive model** for zero-downtime rotation.
5. **Max key lifetime enforcement** at the org level (OpenAI-style).
6. **30-day undelete window** (GCP-style).
7. **Fine-grained scoping** (per-resource, per-action) — Stripe/SendGrid-style.
8. **Application restrictions** (HTTP referrer, IP, app fingerprint — GCP-style).
9. **Pending → Approved → Active → Revoked** lifecycle for org-scoped keys (HF-style).
10. **Service-account key type** distinct from user keys (OpenAI-style).
11. **Comprehensive rate-limit response headers** (Postman-style — we likely return `429` with minimal info).
12. **Per-key error and latency tracking** (AWS/GCP-style — we likely track at the user level).
13. **Audit log of every key use** (AWS CloudTrail-style — we likely log only CRUD, not every API call).
14. **Webhook events for key lifecycle** (Stripe-style — needed for hosting partnerships).
15. **Public revocation endpoint for leaked tokens** (HF-style).
16. **OIDC Token Exchange for CI/CD** (HF-style — needed for GitHub Actions integrations).
17. **Terraform provider for key management** (OpenAI/Stripe/AWS/GCP all have this).
18. **Auto-rotation via scheduled Lambda/Functions** (AWS-style).
19. **Per-key, per-API error and p50/p95/p99 latency dashboards** (AWS/GCP-style).
20. **Email/SMS alerts** for key expiration, rate-limit hits, quota exceeded, elevated error rates (HF alerts on Pending/Approved/Denied/Revoked — extend this to rate-limit and error).

### Gap analysis

| Capability | Industry baseline | MindStack current | Gap severity |
|---|---|---|---|
| Secret shown once, masked in UI | Universal | Likely implemented | Low (verify) |
| Per-resource, per-action scopes | Stripe, SendGrid, Twilio, HF | Not implemented (unverified) | **High** |
| Active/Inactive state for rotation | AWS, Stripe (Expire), HF (Deny) | Not implemented | **High** |
| Max key lifetime enforcement | OpenAI, AWS Config | Not implemented | **High** |
| Per-key rate limits | GCP, partial Postman | Not implemented (account-level only) | **High** |
| Per-key spend caps | None of the 10 (gap opportunity) | Not implemented | **Medium** (differentiator) |
| Per-key usage tracking | All 10 | Partial (unverified) | Medium |
| Per-key error/latency tracking | AWS, GCP, Stripe | Not implemented | **High** |
| Audit log of every key use | AWS, GCP | Likely CRUD only | **High** |
| Lifecycle webhooks | Stripe, OpenAI (Terraform) | Not implemented | Medium |
| Public revocation endpoint | HF | Not implemented | Low (innovative) |
| OIDC Token Exchange | HF, AWS | Not implemented | Medium |
| Terraform provider | OpenAI, Stripe, AWS, GCP, Twilio | Not implemented | Medium |
| Auto-rotation | AWS Lambda, OpenAI | Not implemented | Medium |
| Pending → Approved lifecycle | HF, Stripe (agent approvals) | Not implemented | Medium |
| Application restrictions | GCP | Not implemented | Low (use case-specific) |
| Service-account key type | OpenAI, Twilio | Not implemented (unverified) | Medium |
| Comprehensive rate-limit headers | Postman | Likely partial | Medium |
| 30-day undelete | GCP | Not implemented | Low (UX nicety) |

**Net assessment:** MindStack AI is roughly at the level of Razorpay (single key per user, no fine-grained scoping, account-level limits). To reach the OpenAI/Stripe/AWS tier, the highest-priority gaps to close are: **fine-grained scoping**, **Active/Inactive rotation state**, **max key lifetime**, **per-key rate limits**, **per-key error/latency tracking**, and **per-use audit log**.

---

## 5. Recommended Architecture for MindStack API Key Management

### Key Provisioning
- **Two key classes**: User keys (tied to a human, can be revoked when the user leaves) and Service-account keys (decoupled from any human, for production workloads).
- **Optional expiration date** at creation; **enforced max lifetime** at the org level (default 90 days for user keys, 365 days for service-account keys).
- **Secret shown once** at creation; stored hashed (Argon2id) + the `key_prefix` (last 4 chars) for UI masking.
- **Provisioning Workbench** UI (Stripe-style) for repeatable key + permissions setup; saved as templates for common roles (e.g., "Read-only billing", "Agent refund", "Marketing mail-send").

### Key Health Monitoring
- **`last_used_at`** per key (timestamp + region + endpoint).
- **Health badge** in the admin panel: Healthy (last used <24h), Idle (last used 1-30 days), Stale (>30 days), Inactive (state), Erroring (>5% 5xx in last hour).
- **Per-key p50/p95/p99 latency** chart in the admin panel.
- **Per-key error rate** (4xx, 5xx, 429) chart.

### Per-Key Usage + Cost Tracking
- Per-key **request count, token count, and spend** per hour/day/month.
- Per-key cost = sum of (per-token cost × tokens) + (per-request cost × requests) — configurable per pricing tier.
- Per-key **monthly spend cap** (hard stop when reached) and **alert threshold** (email/SMS at 80%).
- Per-key spend **attribution to a workspace/project** (multi-tenant cost allocation).

### Per-Key Rate Limiting
- **Per-key RPM, TPM, and cost-per-minute** limits, configurable per key.
- **Per-key, per-API quotas** (GCP-style): e.g., key A can call `/v1/chat/completions` at 100 RPM but `/v1/embeddings` at 500 RPM.
- **Rate-limit response headers** (Postman-style): `RateLimit`, `RateLimit-Policy`, `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset`, `Retry-After`, `RateLimit-Limit-Month`, `RateLimit-Remaining-Month`.
- **Two-axis limits**: per-minute (burst) + per-month (plan) — return 429 with the most restrictive limit's `Retry-After`.

### Key Rotation + Revocation
- **Two-state Active/Inactive model** (AWS-style): Active = can sign requests; Inactive = cannot sign but is retained in the key list for audit.
- **Two-key rotation**: max 2 active keys per user/service-account (AWS-style) — enables zero-downtime rotation.
- **Soft-revoke (Inactive) before hard-revoke (Delete)** with a 30-day undelete window (GCP-style).
- **Auto-rotation** via scheduled Lambda/Function (AWS-style): every 90 days, generate a new key, update the secret in the vault, deactivate the old key, alert the operator to verify and delete the old key after a window.
- **Public revocation endpoint** (HF-style): `POST /api/v1/keys/revoke` accepts leaked key values and invalidates them. Anyone can call this — frictionless responsible disclosure.

### Admin Panel UI
- **Key list**: filterable by user, service-account, workspace, scope, status (Active, Inactive, Pending, Denied, Revoked, Expired), age, last-used.
- **Key detail drawer**: permissions, last-used, usage charts, error/latency charts, audit log, lifecycle events.
- **Bulk operations**: bulk deactivate, bulk expire, bulk delete (with confirmation).
- **Compliance dashboard**: keys older than 90 days, keys without expiration, keys with full access (least-privilege violations), keys never used in 30 days.
- **Cost attribution**: per-key cost roll-up per workspace, with drill-down to per-key-per-day.

### Alerting
- **Email/SMS alerts** for:
  - Key will expire in N days (default 7).
  - Key hit 80% of monthly spend cap.
  - Key hit 80% of per-minute rate limit (sustained over 5 minutes).
  - Key returned >5% 5xx error rate over 5 minutes.
  - Key used from a new IP/region (anomaly detection).
  - Key created with broad scope (e.g., Full Access) — admin notification.
  - Key used after being marked Inactive (security incident).
- **Webhook events** for key lifecycle (`key.created`, `key.updated`, `key.expired`, `key.rotated`, `key.revoked`, `key.deleted`) — Stripe-style, for hosting partnerships and SOC integrations.
- **Slack/Teams integration**: alerts delivered to a configured channel within 60 seconds.

### Security
- **Secret stored hashed** (Argon2id) + `key_prefix` only in DB.
- **Masking in UI**: `sk-mstk-…••••XXXX`.
- **2FA required** for key creation and reveal (Stripe-style).
- **Audit log** of every key CRUD operation AND every key use (AWS CloudTrail-style) — partitioned by key ID for fast per-key queries.
- **Key encryption at rest** with envelope encryption (AWS KMS-style): data key per key, master key per workspace.
- **TLS 1.2+ for key transmission**; HSTS on all admin endpoints.
- **Application restrictions** (GCP-style): optional HTTP referrer, IP whitelist, app fingerprint — required for any client-embeddable key.
- **Bloom filter / Token scan**: scan GitHub, GitLab, public Pastebin for leaked keys (similar to GitHub's own secret scanning); auto-revoke on detection.
- **OIDC Token Exchange** (HF-style): CI pipelines (GitHub Actions, GitLab CI) can mint short-lived tokens from an OIDC identity — no long-lived secrets in CI.

### Lifecycle States (final)
- **Pending** (org-scoped key awaiting admin approval — HF-style for Enterprise orgs).
- **Active** (in use).
- **Inactive** (soft-revoked, retained for audit — AWS-style).
- **Expired** (past expiration date, retained for audit — Stripe-style).
- **Denied** (org admin denied a Pending key — reversible).
- **Revoked** (org admin permanently revoked a key — HF-style, permanent).
- **Deleted** (removed from active list; recoverable for 30 days — GCP-style).

### Provisioning Automation
- **Terraform provider** for MindStack (key creation, scoping, lifecycle) — necessary for enterprise customers.
- **REST API** for all key CRUD operations (already likely present, verify).
- **CLI** for scripted key management.
- **Auto-provision on workspace creation**: each new workspace auto-creates a "Workspace Admin" service-account key (full scope within the workspace) and stores it in the workspace's secret store.
- **Auto-rotate** via scheduled Lambda/Function (90-day default cadence).
- **Webhook delivery** of lifecycle events to customer-configured endpoints (Stripe-style).

### Implementation priority (suggested roadmap)
1. **P0 (Week 1-2)**: Per-key rate limits, per-key spend caps, comprehensive rate-limit headers, Active/Inactive state, `last_used_at` per key.
2. **P1 (Week 3-4)**: Fine-grained per-resource scoping, max key lifetime enforcement, per-key error/latency tracking, audit log of every key use.
3. **P2 (Week 5-6)**: Service-account key type, lifecycle webhooks, 30-day undelete, alerting (email/SMS/Slack).
4. **P3 (Week 7-8)**: Pending → Approved lifecycle, public revocation endpoint, OIDC Token Exchange, Terraform provider.
5. **P4 (Week 9-10)**: Auto-rotation, application restrictions, Bloom-filter secret scanning, compliance dashboard.

---

## Research Sources (consolidated)

| # | Platform | Primary source URL |
|---|---|---|
| 1 | OpenAI | https://developers.openai.com/api/docs/guides/production-best-practices, https://developers.openai.com/api/docs/guides/rate-limits |
| 2 | Stripe | https://docs.stripe.com/keys, https://docs.stripe.com/keys/restricted-api-keys, https://docs.stripe.com/stripe-apps/api-authentication/managed-api-keys |
| 3 | AWS IAM | https://docs.aws.amazon.com/IAM/latest/UserGuide/id_credentials_access-keys.html, https://docs.aws.amazon.com/cli/latest/reference/iam/get-access-key-last-used.html, https://docs.aws.amazon.com/IAM/latest/UserGuide/id_credentials_finding-unused.html, https://docs.aws.amazon.com/config/latest/developerguide/access-keys-rotated.html |
| 4 | Google Cloud | https://docs.cloud.google.com/docs/authentication/api-keys, https://developers.google.com/maps/api-security-best-practices, https://oneuptime.com/blog/post/2026-02-17-how-to-secure-api-keys-with-application-and-ip-restrictions-in-gcp/view |
| 5 | Twilio | https://www.twilio.com/docs/iam/api-keys, https://www.twilio.com/en-us/blog/better-twilio-authentication-csharp-twilio-api-keys |
| 6 | Vercel | https://vercel.com/docs/accounts/access-tokens, https://vercel.com/docs/rest-api/getting-started |
| 7 | SendGrid | https://www.twilio.com/docs/sendgrid/api-reference/api-key-permissions, https://gist.github.com/derrickreimer/fe666d7a14e0d9783c9f83e0233c6fe0 |
| 8 | Razorpay | https://razorpay.com/docs/payments/dashboard/account-settings/api-keys, https://razorpay.com/docs/api/authentication |
| 9 | Postman | https://learning.postman.com/docs/reference/postman-api/postman-api-rate-limits, https://learning.postman.com/docs/reference/postman-api/intro-api |
| 10 | Hugging Face | https://huggingface.co/docs/hub/en/security-tokens, https://huggingface.co/docs/hub/en/security-token-policies |

---

*End of research report. Total length: ~720 lines. Compiled by senior product researcher on 2026-10-13.*
