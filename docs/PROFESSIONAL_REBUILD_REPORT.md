# Avemel Intranet — Professional Rebuild Report

Audit date: 2 November 2026. Scope: repository source and deployment design. Mode: static, offline, audit only.

## 1. Executive summary and readiness verdict

**Verdict: not ready for an unrestricted production HR rollout. Modernize incrementally; preserve the UI and workflows.** The application has a credible foundation: Next.js App Router, strict TypeScript, small domain libraries, parameterized SQL, SQLite foreign keys/WAL, a leave ledger, transactional approvals, employee ownership checks, and extensive engine test source. A wholesale rewrite would discard useful behavior and increase migration risk.

Production blockers are primarily security boundaries and workflow integrity. A manager can invoke take-on verification with a password-reset option for an arbitrary employee, including an administrator with a take-on record. Passwords derived from identity numbers and weak temporary passwords amplify that risk. All managers can read all employee documents; the ordinary staff calendar exposes named leave categories and pending requests. Several workflows commit business records before validating or saving attachments. Leave costing, previews, attendance marking, and certificate checks apply inconsistent calendar rules.

The reported **“Unknown decision”** error is traceable to a server branch expecting a button-supplied `decision` field. The form has no independent decision field. Loss of the submitter value is a plausible explanation, but the exact browser/React failure is **not runtime-verified**. Do not present a React version defect as established fact.

Existing operational work should be retained: a non-root container, persistent volume, database health check, Caddy HTTPS configuration, backup and restore scripts, and deployment documentation. These do not establish that backups, offsite copies, monitoring, or restore drills are actually operating.

No current dependency CVE verdict is possible within the user's offline constraint. Locked versions were inspected; no registry, advisory service, or external system was contacted. No packages were installed, application processes started, database files opened, or test/build scripts executed. Only this report was created.

## 2. Method, evidence and limitations

- Inspected source/configuration and searched routes, layouts, server actions, domain modules, SQL schema, scripts, test source, lockfile and deployment documentation. Evidence uses repository-relative `file:line` references to this checkout.
- Excluded `node_modules`, `.next`, generated artifacts, local databases, uploads, backups, actual roster contents and employee CSV records. Demo seed *code* was reviewed without reading its roster input. Environment templates were identified; secret-bearing runtime environment files were not inspected. Credentials are deliberately omitted here.
- **V — verified:** directly established by source/configuration. **I — inferred:** consequence or risk follows from code but exploit, timing or deployment conditions were not exercised. **U — unverified:** requires browser testing, advisory lookup, infrastructure evidence or business/legal confirmation.
- A verified implementation risk is not proof of a breach. Infrastructure controls may mitigate some findings but are not established by this repository. POPIA and employment-law observations are engineering control gaps and policy-validation needs, not legal opinions or verified statutory violations.
- No runtime quality verdict, passing test count, coverage percentage, performance capacity, secret-history assessment, or actual data-integrity result is claimed. Tests were read, not run, to honor the instruction to create only the report and avoid executing state-changing code.
- No repository `AGENTS.md` or tracked GitHub Actions workflow was found in the inspected tree. Other CI systems or private operational procedures may exist externally.

## 3. Current architecture and feature inventory

```text
Browser: server-rendered pages + React client forms + Tailwind UI
    -> Next.js App Router / server actions / download and messaging routes
    -> src/lib domain functions and direct SQL in some pages/actions
    -> better-sqlite3 singleton, schema/migrations on connection startup
    -> persistent SQLite database + local private document directory

Messaging: persisted conversations/messages + in-process EventEmitter -> SSE
Production: single Node container + volume + Caddy OR Cloudflare Tunnel
Demo: Vercel build creates packaged DB -> per-instance /tmp database/uploads
Operations: CLI bootstrap/import/accrual + shell backup/restore + manual schedules
```

| Area | Existing behavior and source |
|---|---|
| Identity | Email/employee-number login, name roster selection, seven-day database sessions, password change/reset, STAFF/MANAGER/ADMIN roles. `src/lib/auth.ts:33`, `src/lib/users.ts:67`, `src/app/login/actions.ts:12`. |
| Staff | Directory, divisions, managers, employment/pay/workweek fields, probation/contract alerts, create/edit and CSV preview/apply. `src/lib/users.ts:31`, `src/lib/staff-import.ts:226`, `src/app/admin/staff/import/actions.ts:19`. |
| Registrations | Optional unauthenticated intake, personal/banking details, duplicate matching, administrator approval into employee account/details, decline reasons. `src/lib/registrations.ts:195`, `src/lib/registrations.ts:376`. |
| Take-on | Draft, submit/declaration, return, verify and copy selected details to staff record; ID/licence/form uploads. `src/lib/take-on.ts:166`, `src/lib/take-on.ts:255`. |
| Leave | Types, opening balances, monthly accrual, ceilings/expiry/cycles, negotiated annual entitlement, rest days/roster costing, pending reservations, approval/decline/cancel, supporting documents and calendar/register integration. `src/lib/leave.ts:84`, `src/lib/leave.ts:301`, `src/lib/leave.ts:642`, `src/lib/leave.ts:735`. |
| Attendance | Daily self marking, in/out times, optional geofence and flags, HR corrections, bulk absent marking, daily summaries and overtime/statistics. `src/lib/attendance.ts:75`, `src/lib/attendance.ts:189`, `src/lib/attendance.ts:277`. |
| Loans | Loans/advances, quote and affordability display, approval with deduction schedule, repayment capture, settlement and payroll schedule view. `src/lib/loans.ts:29`, `src/lib/loans.ts:136`, `src/lib/loans.ts:197`, `src/lib/loans.ts:289`. |
| Documents | Employee file, payslips, contracts, medical/identity/disciplinary documents, visibility and acknowledgements, authenticated downloads. `src/lib/documents.ts:23`, `src/app/api/documents/[id]/route.ts:10`. |
| Communications | Announcements/read receipts, events/working Saturdays, birthdays/service anniversaries, direct/group messages, SSE updates. `src/lib/announcements.ts:29`, `src/lib/calendar.ts:67`, `src/lib/messages.ts:170`, `src/lib/live.ts:23`. |
| Administration | Reference data, leave rules, flags, locations, holidays, divisions, balance adjustments/accrual, registration approvals and audit writes. `src/app/admin/settings/actions.ts:1`, `src/app/admin/balances/actions.ts:17`, `src/lib/db.ts:155`. |

### Database assessment

The schema covers divisions/users/sessions, attendance/locations, leave types/requests/ledger/holidays, loans/repayments, events, documents, announcements/reads, settings, employee details, import batches, conversations/members/messages, registrations and audit entries (`src/lib/schema.sql:13–632`). Strengths include explicit statuses, useful indexes, attendance uniqueness, repayment sequence uniqueness, foreign keys and a partial unique accrual index (`schema.sql:129`, `:219`, `:273`).

The design mixes identity and employment in `users`; retains overlapping intake, employee-details and import payloads; stores money as REAL and dates as text; and has no versioned migration history. SQLite is a reasonable short-term choice for a measured single-process deployment. It is not evidence of poor quality by itself. Synchronous access, unbounded lists, repeated balance queries, file-local storage and process-local messaging constrain horizontal scaling. No workload measurements justify an immediate database replacement.

## 4. Ranked findings

Severity reflects impact on this HR system. Critical findings block rollout; High findings should close before broad production access. Medium/Low items can follow through controlled releases. Status tags distinguish verified code from conditional impact.

### Critical

**C1 — Manager-accessible password reset crosses the administrator boundary. [V code; I exploitation prerequisites]**

`src/app/admin/take-on/actions.ts:7–16` accepts arbitrary `userId` after `requireManager()` and forwards posted `setPassword`. `src/lib/take-on.ts:261–299` checks only that employee details exist, updates the record, and optionally resets its password to its stored identity number. There is no target-role, relationship, self-review or submitted-state restriction. This bypasses the administrator-only password-reset action (`src/app/admin/staff/actions.ts:83–98`). A manager who knows a target administrator's recorded identity number and whose target has a take-on record can reset and sign in as that administrator. The broader file/details access increases the likelihood of knowing that identity number; actual target records were not inspected.

Remediation: separate credential administration from take-on verification; remove identity-derived credentials; enforce an explicit actor/target policy inside the application service, including protected administrator accounts. Regression tests must submit the action directly as a manager, not only inspect hidden buttons.

### High

**H1 — Predictable employee credentials and no sign-in throttling. [V]**

`src/lib/users.ts:246–263` uses identity numbers for initial/reset passwords; `src/lib/passwords.ts:27–28` generates a fixed prefix with only 8,999 possible numeric suffixes. `src/app/login/actions.ts:12–25` contains no attempt throttling or failed-login audit. No forced temporary-password change/expiry is modeled in `src/lib/schema.sql:27–79`. Identity numbers are personal data, not secret credentials. Replace with random, expiring, single-use activation/reset tokens and employee-chosen passwords; add bounded attempts and security event logging. Existing salted scrypt and constant-time comparison should be retained while hash policy is made configurable/versioned (`passwords.ts:11–23`).

**H2 — Manager access is global across sensitive employee records. [V; U intended scope]**

`src/lib/auth.ts:93–102` implements coarse role checks only. `src/lib/documents.ts:148–151` allows every manager to read any document. Staff/detail and registration pages require a manager without employee relationship filtering (`src/app/admin/staff/[id]/page.tsx:26–31`, `src/app/admin/registrations/[id]/page.tsx:14–17`). Leave/loan actions reject self-decisions but do not enforce reporting line or division (`src/app/admin/leave/actions.ts:8–29`, `src/app/admin/loans/actions.ts:8–38`). Division selection is explicitly presentation-only (`src/app/login/actions.ts:27–29`). Confirm the actual delegation model with HR, then implement least-privilege scopes; do not invent department isolation as an existing requirement. Medical, banking, pay and disciplinary permissions need explicit decisions.

**H3 — Ordinary staff can see named leave types and pending requests. [V; U approved disclosure policy]**

`src/app/staff/calendar/page.tsx:15–24` calls the shared calendar without a user filter. `src/lib/calendar.ts:99–124` returns all pending/approved leave with employee names and type labels. Sick/parental categories can disclose sensitive circumstances. A staff-facing availability view should reveal only HR-approved information, typically approved absence without its category; retain detailed HR visibility behind authorization. Also remove admin-only destination links from staff entries.

**H4 — Upload validation permits active content to be served on the application origin. [V weakness; I exploitability]**

`src/lib/documents.ts:70–83` trusts client-supplied MIME, accepts empty MIME, and does not inspect file signatures. `src/app/api/documents/[id]/route.ts:23–26` reflects stored MIME and serves inline. No sandbox/CSP or isolated download origin is configured there. A forged allowed type containing active HTML may be interpreted differently by a browser, particularly outside Caddy's `nosniff` protection. Actual browser execution was not tested. Validate signatures/types and extension agreement, quarantine/scan uploads, and use attachment or sandboxed/isolated previews with headers applied in every deployment. Keep opaque names and basename path protection.

**H5 — Record creation and document saving can disagree. [V]**

Leave request creation precedes file validation/write; file failure returns a form error after the request exists (`src/app/staff/leave/actions.ts:67–81`). Loans follow the same pattern (`src/app/staff/loans/actions.ts:40–54`). Take-on commits the form and ignores `saveDocument` error results (`src/app/staff/take-on/actions.ts:14–34`). File bytes are written before the document row, and deletion removes bytes before metadata (`src/lib/documents.ts:83–115`, `:160–166`). Results include apparently failed submissions that actually exist, missing required paperwork and orphaned files. Stage/validate attachments before committing; use explicit pending/finalized storage states with cleanup/retry and idempotency. A SQL transaction alone cannot roll back filesystem operations.

**H6 — Leave preview, certificate checks, costing and attendance use different calendars. [V]**

Creation charges with employee rest days and roster settings (`src/lib/leave.ts:698–702`); approval marks attendance with default workweek rules (`:741–783`), omitting those rest days/roster settings. The client preview hardcodes Sunday/weekend assumptions (`src/app/staff/leave/new/leave-form.tsx:55–91`). Certificate checks omit even the employee workweek (`src/app/staff/leave/actions.ts:48–55`). Approval marks full daily statuses for half-day leave. Unmarked attendance and attendance statistics likewise use default weekday rules (`src/lib/attendance.ts:249–273`, `:282–288`). Consolidate effective-dated work patterns and a shared calculation contract; specify how fractional/roster leave appears in attendance before changing it.

**H7 — Posted attendance status can bypass the intended self-service choices. [V]**

`src/app/staff/actions.ts:27–28` casts a posted string to a TypeScript union, which provides no runtime protection. `src/lib/attendance.ts:108–138` persists that value; SQL accepts `LEAVE` and `PUBLIC_HOLIDAY` (`schema.sql:101–109`). A staff action can therefore record administrative-looking statuses without approved leave. Reject values outside the self-service allowlist on the server and protect workflow-owned fields/statuses. Existing ownership limits mean this finding concerns the caller's attendance, not arbitrary employees.

**H8 — Leave approval does not revalidate policy; cancellation destroys history. [V]**

`src/lib/leave.ts:735–768` checks existence/status but does not recheck available balance, active type, supporting documents or changed employee/work-pattern policy. Adjustments or expiry after submission can invalidate the earlier check. `:808–823` allows cancellation of approved/past requests and deletes their ledger entries; the staff action only checks ownership (`src/app/staff/leave/actions.ts:89–97`). Cancellation also deletes matching attendance rather than restoring prior state. Define permitted withdrawal windows/approval authority with HR; use compensating ledger entries and traceable attendance amendments. Preserve the current behavior until that policy decision is approved, with explicit containment for integrity risks.

**H9 — Loan approval permits unbounded terms; repayments are additive without replay protection. [V]**

The approval action checks only `months >= 1`, not a finite integer/upper bound, and has no principal ceiling or first-deduction date validation (`src/app/admin/loans/actions.ts:24–33`). `quote()` rounds terms and `approveLoan()` loops over them (`src/lib/loans.ts:29–36`, `:146–167`), so a crafted manager request can create an excessive synchronous workload. Request validation's 36-month cap is not applied at approval (`:94–101`). Repayment capture adds the posted amount each time and permits overpayment (`:197–225`; action `:52–58`), so double submission can inflate recovery and settle early. Validate all terms and introduce unique payroll/payment references, overpayment policy and reversal entries. Affordability is advisory: missing salary returns `affordable: true` (`:65–70`) and approval does not enforce it. Whether a hard stop or documented override is appropriate requires HR/finance confirmation.

**H10 — Backup success can conceal missing documents; restore instructions conflict. [V]**

The online SQLite backup and integrity check are good. However, `scripts/backup.sh:38–55` snapshots the database then separately copies live uploads, suppressing copy failures with `|| true`. It checks archive readability, not whether every document row has its file. `scripts/restore.sh:63` also suppresses file-copy failures. The default backup resides on the same volume (`backup.sh:19–20`) and the archive itself has no encryption step (`:54–58`); offsite encryption/scheduling are documented expectations, not verified controls. `DEPLOYMENT.md:195–196` stops the app then suggests `docker compose exec` into that stopped app, which cannot execute. Use a maintenance snapshot or coordinated storage scheme, a manifest with hashes/reconciliation, fail on missing files, encrypted offsite copies, alerts and a tested stopped-service restore method.

**H11 — Insecure deployment/demo modes must be excluded from production. [V; U deployment exposure]**

`docker-compose.lan.yml:15–18` publishes HTTP and disables secure cookies; credentials, session tokens and HR data cross the LAN unencrypted. `vercel.json:8–15` enables demo mode with scratch storage and a repository-configured shared gate credential. `src/middleware.ts:37–40` disables the gate if its credential is absent. `src/app/login/actions.ts:56–65` supports demo impersonation. Demo seed code explicitly reads a company roster (`src/lib/demo-seed.ts:54–65`, `:143–155`); its contents were excluded. Enforce production startup invariants, synthetic-only demos and separate deployment identities/artifacts. Never deploy real HR workflows to the `/tmp` demo arrangement. Rotate/remove repository-shipped gate credentials without reproducing their values.

### Medium

**M1 — “Unknown decision” has a fragile submitter contract. [V branch; U exact reproduction]**

`src/app/admin/leave/actions.ts:10–31` expects lowercase `approve`, `decline` or `cancel`. `src/app/admin/leave/[id]/decision.tsx:13–14,42–57` supplies `decision` only on the clicked submit button; both buttons become disabled on pending. A submission without that successful control produces an empty decision and deterministically returns the reported error. Enter-key/programmatic submission and interaction with pending-state serialization require browser verification. Matching patterns exist in loans and take-on (`src/app/admin/loans/[id]/decision.tsx:128–132`; `src/app/admin/staff/[id]/take-on-review.tsx:65–69`). Use explicit intent-bound action handlers or a reliably populated field, validate intent early, and test the actual browser submissions. Do not silently default a missing decision to approval.

**M2 — Startup migrations are unversioned and not atomic as a migration sequence. [V]**

`src/lib/db.ts:49–50,102–150` executes current schema, adds missing columns and performs backfills whenever a connection initializes. No migration journal/checksum or deployment lock exists. Added columns do not carry all constraints from fresh schema, e.g. workweek (`db.ts:103` versus `schema.sql:42–43`). An error can leave a partly advanced database. Baseline old/fresh variants, introduce ordered reviewed migrations, and run them as a controlled deployment job with backup/rehearsal.

**M3 — Race-sensitive transitions and identifiers lack database-level guarantees. [V structure; I concurrency failures]**

Approval/repayment reads precede transactions, and updates do not condition on prior status/version (`src/lib/leave.ts:737–750`; `src/lib/loans.ts:142–156,199–213`). The current synchronous singleton reduces same-process interleaving, but CLI jobs or multiple processes change that assumption. Human references use `COUNT + 1` (`leave.ts:621–626`, `loans.ts:12–17`, `users.ts:87–89`), risking collisions after deletions or concurrent writers. Use atomic sequences, status/version predicates, transaction-local checks and command idempotency. Add a uniqueness guarantee for the intended single leave debit per request alongside accrual uniqueness.

**M4 — Weak validation of dates/numbers and incomplete integrity constraints. [V]**

`src/lib/date-utils.ts:19–37` constructs dates without strict round-trip validation and iterates unbounded ranges. Leave validation mostly checks presence/order (`src/lib/leave.ts:642–695`). Staff validation does not comprehensively validate role/pay/status enums, salary, manager cycles or employment date relationships (`src/lib/users.ts:135–180`); some enum errors fall to SQL. The schema uses REAL for money and leaves key positivity/date constraints unspecified (`schema.sql:57,176–180,239–247,266–267`). Introduce runtime schemas, finite bounds, strict date-only values, integer cents for money and explicit precision for leave quantities. Validate before SQL; retain defensive database constraints.

**M5 — Attendance cannot accurately represent overnight shifts and partial leave. [V]**

`src/lib/attendance.ts:50–59,155–178` uses same-date HH:MM and clamps negative duration to zero; clock-out looks up today's row, so a prior-day open shift is not found. One row/status per employee/day and full-day leave upserts cannot faithfully represent work plus half-day leave (`schema.sql:97–129`; `leave.ts:770–783`). Define existing operational expectations before adding shift behavior. Store clock instants with a business timezone and model segments only if required; test Johannesburg midnight boundaries and historical corrections.

**M6 — Bulk absent marking trusts stale client IDs. [V]**

`src/app/admin/attendance/actions.ts:34–43` accepts a posted employee list and upserts absence. It does not recompute “still unmarked” at commit time, so a person who clocks in after page load can have that attendance overwritten. Requery eligibility and use conditional insert/update in one transaction; require explicit override for existing records.

**M7 — Public roster and health endpoint disclose unnecessary information. [V]**

`src/app/login/page.tsx:29–35` returns a company roster before authentication; `src/lib/users.ts:71–77` includes employee numbers despite comments claiming otherwise. This helps account enumeration and targeting. Preserve the intended accessible login experience with HR-approved privacy controls. `src/app/api/health/route.ts:11–16` publicly returns headcount and raw error messages. Return minimal health status; expose diagnostics through protected logs/readiness controls.

**M8 — Privacy lifecycle and accountability controls are incomplete. [V repository gap; U organizational compliance]**

The schema stores banking, identity and medical data in intake/employee details, import JSON and documents (`schema.sql:393–454,468–478,544–613`). Applied/discarded import payloads are retained (`src/app/admin/staff/import/actions.ts:74–99`). No implemented retention/disposition schedule, legal-hold workflow, subject-request export/correction procedure, sensitive-read audit or incident workflow was found. Downloads perform no audit write (`src/app/api/documents/[id]/route.ts:10–30`). Confirm purpose, minimum fields, lawful basis, privacy notices, operator agreements, access reviews and retention with the accountable HR/privacy owner. Define deletion across live data, files, exports and eventual backup expiry. Encryption/key management and cross-border operator arrangements require infrastructure evidence.

**M9 — Audit writes often occur outside business transactions; operational logging is thin. [V]**

`src/lib/db.ts:155–168` appends to a mutable same-database table. Leave/loan success audits occur after the business transaction (`leave.ts:785–787`; `loans.ts:169–171`), and password update/session invalidation/audit are separate (`users.ts:266–270`). A failure can commit a change but return an error or omit attribution. Put mandatory business audit rows in the same transaction; forward security events to controlled external retention later. Add correlation IDs, redacted error logging and alerts; avoid identity numbers, banking details, message bodies and raw forms in logs. Caddy access logging alone (`Caddyfile:26–30`) does not provide application/security monitoring.

**M10 — Session and resource lifecycle need hardening. [V]**

Sessions store bearer tokens directly (`src/lib/auth.ts:33–47`; `schema.sql:72–79`); database disclosure exposes live sessions. No idle expiry, periodic expired-session cleanup, MFA or session-management UI was found. Password changes do invalidate all sessions (`users.ts:266–270`), a useful control to keep. SSE authenticates only when opened, has no explicit connection limit/revocation check and uses process-local delivery (`src/app/api/messages/stream/route.ts:13–44`; `src/lib/live.ts:23–51`). Hash session tokens at rest, define privileged reauthentication/MFA requirements, bound sessions/streams and ensure revocation/reconnect behavior. SSE notifications here contain IDs, not complete message bodies; subsequent fetch authorization still matters.

**M11 — Registration anti-abuse depends on proxy trust. [V; U effective edge controls]**

Registration reads the leftmost `x-forwarded-for` or `x-real-ip` (`src/app/register/actions.ts:38–50`). Empty addresses bypass source counting (`src/lib/registrations.ts:157–173`). Correctness depends on trusted edge normalization, which is not proven for every topology. Keep the implemented source limiter, add trusted proxy configuration, bounded input/password sizes and edge/application rate limits. Confirm mailbox verification and duplicate-identity review policy without assuming registrations should automatically be accepted or denied.

**M12 — Test breadth is valuable, but release assurance is incomplete. [V source; U results]**

`tests/engine.test.mts:15–52` uses a temporary database and exercises domain code. Suites cover accrual, leave, rest days, loans, geofence, imports, take-on, identity passwords, registration, messaging and redirects. There is no browser harness/action integration/security matrix, migration/restore suite or CI configuration in this checkout. Some tests explicitly endorse identity passwords (`tests/engine.test.mts:1013`), so passing them would preserve an unsafe policy. `package.json:14` uses `next lint`, but no ESLint dependency/config is present (`:33–41`); command compatibility must be validated against the locked Next CLI. Replace it with an explicit lint setup during implementation. No execution results are claimed.

**M13 — Production headers and deployment reproducibility differ by topology. [V]**

Security headers are in Caddy (`Caddyfile:15–21`), not Next config (`next.config.ts:3–17`); tunnel/LAN arrangements bypass Caddy. There is no CSP in those configurations. The action body limit is 10 MB (`next.config.ts:15`) while the file allowance is also 10 MB (`documents.ts:9,71`), so multipart overhead or several individually valid attachments can hit the framework limit before friendly validation. Base/tunnel image tags float (`Dockerfile:8,14,22`; `docker-compose.tunnel.yml:18`). Add common response headers, test proxy origins/CSRF behavior, align aggregate upload limits and build immutable tested artifacts. Docker explicitly targets Node 22; the audit shell reports Node 24, reinforcing the need for a consistent toolchain.

**M14 — Policy and calendar reference data require HR validation and ongoing ownership. [V code; U policy correctness]**

`src/lib/reference-data.ts:39–56` embeds accrual/forfeiture/parental/family assumptions. The cap comment describes payout while accrual code simply stops crediting at the ceiling (`src/lib/leave.ts:549–559`); no payout integration was found. The holiday bootstrap seeds fixed dates for one year and delegates movable holidays to Settings (`reference-data.ts:74–91`). Do not claim these rules are legally correct from code comments. Agree policies with HR and qualified advisers, distinguish enhanced benefits from statutory minima, approve future-year/observed holidays and implement effective dates rather than retroactively changing historical calculations.

**M15 — Import application and batch completion are separate commits. [V]**

`src/app/admin/staff/import/actions.ts:71–83` applies a transactional import and only then marks its batch applied. A failure between them leaves a pending batch whose employee updates already happened. `scripts/import-staff.ts:87–97` exports temporary credentials without an explicit restrictive file mode and advises ID-based passwords. Combine batch state/audit with the import transaction; retain preview/revalidation, use idempotent batch IDs, and replace credential exports with controlled activation.

### Low

**L1 — Data access is coupled to presentation and uses broad row projection. [V]**

Some pages query SQL directly (`src/app/admin/documents/page.tsx:48–73`); `users.ts:23–28` and `auth.ts:66` select all user columns, including password hashes at runtime despite narrower TypeScript types. Explicit mapping in the staff edit form avoids passing an entire row there (`src/app/admin/staff/[id]/page.tsx:476–505`); no blanket client-side hash leak is claimed. Introduce repositories and narrow DTOs; add `server-only` boundaries consistently where appropriate.

**L2 — Unbounded lists and repeated per-person calculations limit growth. [V; U performance impact]**

`src/lib/users.ts:31–55`, `src/lib/leave.ts:853–870` and `src/lib/loans.ts:252–268` return all matches; balance derivation runs several queries per employee (`leave.ts:301–324`). Messaging already bounds initial history and catch-up queries (`src/lib/messages.ts:117–130`), a useful pattern to retain. Add pagination, aggregate queries and representative synthetic load tests before prescribing caches or a larger platform.

**L3 — Tooling and operational documentation need consistency. [V]**

`package.json:19–20` uses POSIX reset commands in a repository deployed/developed on Windows. Documentation describes exercised restores (`README.md:391–392`) without reproducible evidence in this checkout, and demo comments conflict about invented versus company roster data (`src/lib/demo.ts:2–7`; `src/lib/demo-seed.ts:143–155`). Replace stale assurances with executable release evidence and clearly separate synthetic demos, bootstrap and production recovery. Do not run reset/seed commands against production.

## 5. Known-bug diagnosis and verification plan

| Bug | What is verified | Required confirmation and acceptance |
|---|---|---|
| Leave approval “Unknown decision” | Missing/unrecognized posted intent reaches the exact error branch; button-only intent is fragile (M1). No casing mismatch exists between the displayed approve/decline buttons and server comparisons. | Inspect submitted field names with values redacted in an isolated synthetic environment. Exercise mouse, keyboard, Enter, pending state, double-click, JS enabled/disabled and slow responses. Both decisions must reach the correct branch; missing/invalid intent must fail without mutation. |
| Incorrect rest-day/roster attendance after approval | Costing and register generation call different calendar inputs (H6). | A Sunday-working employee with weekday rest days must be charged and marked consistently. Agree roster/fractional marking semantics; test before/after schedule changes. |
| Incorrect displayed leave days/document threshold | Client preview and certificate check use different rules from saved request (H6). | Shared fixtures must produce identical quotes/validation/saved quantities, including half-days on holidays/rest days and six-day Saturdays. |
| Form error despite request creation; take-on attachment disappears | Request/form saved first; returned document errors handled late or ignored (H5). | Invalid MIME, oversized upload, disk full and failed SQL must leave a clear recoverable state, no duplicate request and no false success. |
| Bulk absence overwrites a recent clock-in | Submitted IDs upsert absence without rechecking (M6). | Clock in after manager page load, then submit bulk absence: the recorded presence must survive. |
| Overnight shift cannot close normally | Clock-out looks at today's record and same-day times (M5). | Validate whether overnight work is currently required; if so, close the open shift across midnight with correct duration and date attribution. |

## 6. Keep, refactor or replace

| Component | Decision | Reason |
|---|---|---|
| UI, branding, navigation, responsive forms | Keep; characterize before changes | Preserve familiar employee/HR journeys and labels. Establish screenshot and accessibility baselines. |
| Next.js/React/TypeScript/Tailwind | Keep and maintain | Suitable stack; no demonstrated need for a frontend rewrite. Upgrade only after compatibility/security verification. |
| Domain modules and SQL queries | Refactor incrementally | Introduce actor-aware services, runtime input schemas and narrow repositories; migrate one workflow at a time. |
| Leave ledger | Keep concept; refactor mutations | Explainable balances are valuable; replace destructive cancellation with reversals and strengthen invariants. |
| Identity-number/short temporary passwords | Replace | Personal identifiers and low-entropy shared formats are unsuitable credentials. |
| Coarse RBAC | Refactor | Keep role vocabulary initially; add explicit resource/field/approval policies after HR confirms scopes. |
| Sessions | Harden; evaluate maintained identity integration | Preserve employee-number accessibility for staff without email. SSO/MFA is an option to validate, not an assumed requirement. |
| SQLite | Keep initially; conditionally migrate | Suitable for one persistent server while measured workload fits. PostgreSQL is the preferred expansion target for multiple instances/stronger operational requirements. |
| Startup schema patching | Replace | Ordered, tested, reviewed migration history is necessary regardless of database engine. |
| Local uploads | Harden now; optionally move behind storage interface | Private storage can work on one server. Object storage becomes useful for durability, independent scaling and isolated downloads. |
| In-process messaging bus | Keep for one process | Add revocation/bounds and delivery recovery. Use a broker only when deploying multiple processes. |
| Backup scripts and deployment guides | Retain and repair | Online SQLite backup, non-root runtime and documented HTTPS are valuable; completeness, restore usability and monitoring need evidence. |
| Engine tests | Keep and extend | Convert unsafe-policy tests, add browser/action authorization and failure-path coverage. |

## 7. Recommended production architecture and stack

Use a **modular monolith**, preserving existing routes and UI. Pages/actions should call application services that accept a trusted actor, validate commands, authorize resources, execute transactions and emit audit events. Repositories own SQL and map narrow DTOs. Pure calculation modules share date/work-pattern rules across previews and authoritative server decisions. The server must always recalculate.

Retain Next.js with TypeScript strict mode and Tailwind. Select a maintained, security-reviewed identity/session solution or harden the current implementation behind an adapter; support staff who lack work mailboxes. Privileged MFA, activation/recovery and role administration must be explicitly designed. A runtime validation library may help, but choosing/installing one is implementation work, not part of this audit.

For the first production hardening release, use one long-running Node container on durable encrypted storage, HTTPS in every mode, a restricted service identity, controlled backups and a single writer topology. Keep SQLite behind repositories while capacity is measured. Use PostgreSQL with reviewed SQL migrations when independent instances, high availability or measured contention justify it; integer minor units/precise quantities and transactions apply to either engine. Avoid introducing microservices or a queue merely for architectural appearance.

Abstract private document storage and use quarantine, checksums, explicit availability states and authorized downloads. Move to private object storage with lifecycle controls if needed; never make the bucket public. Structured redacted application logs, security event monitoring, job outcomes and backup-age alerts belong in operations. A transactional outbox is appropriate when reliable external audit/notification delivery is added; an in-process emitter alone is not durable delivery.

Retain manual/business approval steps. Do not introduce payroll execution, email sending, biometrics, integrations or new HR approval tiers without confirmed requirements.

## 8. Dependency and technical-debt assessment

Declared versions are ranges, not proof of what is installed or deployed. The lockfile resolves Next **15.5.25** (`package-lock.json:2123–2126`), React/React DOM **19.2.8** (`:2311–2323`), better-sqlite3 **11.10.0** (`:1518–1521`), tsx **4.23.13** (`:2590–2593`), TypeScript **5.9.3** (`:2621–2624`), esbuild **0.28.2** (`:1668–1671`), top-level PostCSS **8.5.28** (`:2230–2233`) and Next's nested PostCSS **8.4.31** (`:2175–2178`). The native SQLite binding and the runtime copy of build tooling increase compatibility/supply-chain maintenance needs (`Dockerfile:50–56`).

**No specific CVE is verified and no “zero vulnerabilities” claim is made.** Online `npm audit`, advisory lookups, image scanning and installed-tree inspection were excluded. Later, with authorization, inventory the deployed artifact/SBOM, check official vendor advisories and transitive/OS/native dependencies, distinguish build-only from runtime exposure, and test the smallest supported patch upgrade. Review advisories affecting App Router/server actions and file-serving behavior specifically; do not label the declared minimum Next version as the deployed version. Floating images also need digest tracking and a patch cadence.

Highest-value debt reduction: remove credential-policy coupling from HR workflows, centralize authorization/calculation/validation, version migrations, make audit and command results atomic, repair storage consistency and create reproducible release evidence. Cosmetic component splitting comes after these risks.

## 9. Phased implementation roadmap and acceptance tests

These are future implementation recommendations, not changes performed. Each phase requires reviewable changes and HR acceptance of affected behavior. No unsupported calendar duration or budget is assumed.

| Phase / dependencies | Deliverables | Acceptance criteria and tests |
|---|---|---|
| **0. Characterize and contain** — first | Synthetic fixtures; route/role/workflow inventory; UI baseline; approved access/policy matrix; reproducible Node 22 environment; isolate demos; recovery rehearsal plan. | No real employee data in fixtures, preview images or logs. Capture staff/manager/admin desktop/mobile journeys. Inventory every action and API against actor/resource rules. Confirm intended cancellation, rest-day, certificate, loan and privacy policies with owners. Rehearse a disposable restore and establish a rollback artifact before state-changing work. |
| **1. Close access/credential blockers** — phase 0 | C1/H1/H2/H3/H7/H11 fixes; activation/recovery; role/target policy; HTTPS startup guards; rate limiting; unified headers. | Direct action/API tests reject manager resets of administrator accounts, cross-scope access and self-approval. Staff cannot submit administrative attendance states or read another employee's files. Calendar shows only approved disclosure. Temporary credentials expire and cannot be reused; password changes revoke sessions. Verify login accessibility for staff without mailboxes, cookie flags, origin/CSRF controls and demo exclusion. |
| **2. Stabilize workflows and storage** — phase 1 policy decisions; phase 0 UI baseline | Explicit decision intents; shared leave quote/costing; attachment staging; typed state transitions; cancellation reversals; bounded loan approval/payment idempotency; stale absent protection. | Browser tests cover approve/decline/invalid intent, keyboard and slow/double submissions. Leave debit occurs once and matches the saved quote/register for five-/six-day, weekday rest, roster, half-day and holiday cases. Failed storage leaves no false success or duplicate. Concurrent/delayed approval respects policy. Replayed repayment reference has one effect; partial/final/reversal/overpayment paths reconcile. Staff registration -> admin approval -> activation -> take-on -> HR verification remains usable. |
| **3. Database and migration discipline** — phase 2 invariants | Baseline schema variants; ordered migrations; constraints; money/quantity precision; atomic batch/audit state; repository/DTO boundaries. PostgreSQL migration only if justified. | Fresh and historical synthetic schemas reach equivalent constraints. Run upgrade twice safely, inject failure and recover from backup. Check foreign keys, duplicate references, one decision/debit and exact repayment totals. Reconcile balances and file manifests before/after. Race tests use independent connections/processes. No historical leave is silently recalculated or rounded away. |
| **4. Privacy and operations** — phases 1–3; storage contract from phase 2 | Approved retention/access-review/subject-request processes; read auditing; encrypted offsite backups; complete manifests; corrected restore runbook; job outcomes/alerts; redacted structured logs. | Restore database and every referenced file into isolated storage, verify hashes/relationships and login/approval behavior, and record recovery time/loss against business-approved RTO/RPO. Simulate missing file, failed copy, failed upload, missed accrual, failed backup, full disk and expired backup age; require a visible failure/alert. Test retention with legal holds and backup expiry; no protected field appears in operational logs. |
| **5. Release assurance and measured scale** — phases 1–4 release gates | CI lint/typecheck/unit/integration/browser/security checks; lockfile/SBOM/image scanning; immutable artifact staging/promotion; capacity testing; conditional database/storage/broker expansion. | Every release has traceable artifact digest and check results. Run seeded role/workflow smoke tests behind the actual proxy. Roll back the app only when schema-compatible, otherwise restore/reconcile per runbook. Measure p95 latency, SQLite contention, synchronous hashing/query cost, SSE fanout and storage growth against agreed targets. Multiple instances require shared durable data/files and cross-instance event delivery before activation. |

Cross-phase workflow regression matrix: leave apply/attach/approve/decline/withdraw/accrue/import/expire; clock in/out/flag/correct/bulk absent; loan request/approve/decline/withdraw/repay/settle; employee create/edit/terminate/reset/import; registration duplicate/approve/decline; take-on draft/submit/return/verify; document owner/visibility/acknowledge/delete; announcement read receipts; message membership/send/delete/reconnect. Test STAFF, MANAGER, ADMIN, terminated and unauthenticated actors wherever applicable. Include negative tests against direct action calls and guessed identifiers.

## 10. Migration strategy and risks

1. **Inventory safely.** A future authorized migration must enumerate actual schema variants, volume size, file manifests and data anomalies in a protected environment. This audit did not access those records. Document the schema baseline and business-approved mappings.
2. **Protect a recoverable baseline.** Produce a coordinated database/files backup, encrypt and verify it, restore it in isolation, and record counts, checksums and ledger/loan totals. Keep backup keys recoverable under controlled access.
3. **Use expand/contract changes.** Add columns/tables/services behind compatible interfaces; backfill deterministically with an explicit migration version. Preserve IDs/references, actors, original timestamps, declarations, statuses, documents, acknowledgements and financial/leave history. Retain older reads until reconciliation passes.
4. **Treat historical calculations as records.** Fix future commands and create explainable adjustments for agreed historic corrections. Never silently recost old leave after rest-day/rule changes. Do not bulk convert money to cents without rounding/reconciliation rules. Reversals must preserve audit history.
5. **Migrate credentials deliberately.** Retain verifiable salted hashes where appropriate; force replacement of identity-derived/weak credentials through a controlled rollout. Do not export plaintext passwords. Revoke sessions at cutover; if token hashing changes, use an intentional re-login plan rather than assuming format compatibility.
6. **Cut over one writer.** If moving to PostgreSQL/storage service, rehearse conversion first, then use a bounded write freeze for the final consistent export and file copy. Reconcile keys, counts, statuses, leave balances, repayments, hashes and visibility. Avoid dual-writing two databases without a designed reconciliation protocol.
7. **Define rollback before release.** Additive schema changes permit the old app only while compatible. After new writes or incompatible migrations, restore requires a loss/reconciliation decision, not simply switching a container tag. Keep the old store read-only until retention requirements are met; never run two authoritative live stores.

Primary risks are undocumented HR policy embedded in code/tests; payroll/balance changes from rounding or calendar corrections; accidental access changes; activation friction for staff without mailboxes; file/DB divergence; an office server's power/network/disk dependence; and turning on replicas before replacing local-state assumptions. Mitigate through synthetic characterization, business sign-off, staged releases, controlled migration rehearsal and measurable recovery evidence.

## 11. Production deployment checklist

- [ ] All Critical and release-blocking High findings closed or explicitly contained with accountable approval; no unresolved manager-to-admin credential path.
- [ ] Production rejects demo mode, scratch database paths, insecure cookies and HTTP. External endpoint, trusted proxy headers and action origins tested in the chosen topology.
- [ ] Strong activation/reset procedure and privileged protection working; bootstrap admin provisioning verified in isolation; no seed/reset command in production startup.
- [ ] Privacy/access matrix approved; terminated accounts blocked; session revocation, document authorization and staff calendar minimization tested.
- [ ] Runtime input validation, idempotency and transaction constraints tested; missing document/loan/leave errors recover cleanly.
- [ ] Target Node/runtime/native binding verified; lockfile install, build, static checks, engine and browser/security tests pass in CI. Advisory/image/SBOM review completed when network access is authorized.
- [ ] Immutable image, non-root identity, durable encrypted volume, restricted host access, capacity limits, disk monitoring, health/readiness and graceful restart behavior validated.
- [ ] Reviewed migrations rehearsed on all known starting schemas; one migration runner/one authoritative writer; pre-deployment backup verified.
- [ ] Upload validation/quarantine/headers/aggregate sizes and storage cleanup tested; all document references reconcile to stored bytes.
- [ ] Accrual and backup schedules installed on the actual host, with failure/age alerts and approved job identity; future holiday calendar reviewed.
- [ ] Encrypted offsite backup and keys accessible; complete manifest-verified restore successfully rehearsed; approved RPO/RTO recorded. Corrected stopped-container restore procedure documented.
- [ ] Redacted logs/security alerts and access review owners assigned; retention/subject-request/incident procedures approved and tested.
- [ ] Staging smoke tests use synthetic records and match the final proxy; HR validates unchanged UI/workflows on mobile/desktop; rollback/write-freeze plan and release owner recorded.

## 12. First 10 implementation tasks, in priority order

1. **Close manager-driven credential escalation:** remove the password option from take-on verification and enforce actor/target authorization in the service; add direct-action regression coverage for administrator targets and self-review.
2. **Replace identity/weak temporary passwords:** define activation/reset delivery for employees without mailboxes, add expiring single-use credentials, forced replacement and throttled sign-in; update tests that encode the unsafe policy.
3. **Enforce production/demo isolation and HTTPS:** add startup guards, use synthetic demo data, remove/rotate repository gate credentials and standardize security headers for the selected proxy.
4. **Approve and implement resource/field permissions:** agree manager scope, sensitive document access and staff-calendar disclosure; apply the policy to pages, APIs, actions and service methods.
5. **Repair decision submission:** make leave intent explicit, reproduce the original error with synthetic data and add browser coverage; inspect/fix the analogous loan and take-on panels.
6. **Unify leave calculations:** share quote/certificate/register inputs and define roster/half-day semantics; cover weekday rest, holidays and effective policy changes before correcting historical data.
7. **Make document workflows recoverable:** validate/stage before request submission, propagate all save errors, track storage state, clean orphans and reconcile database/file manifests.
8. **Strengthen commands and transitions:** validate self-attendance choices, protect bulk absent marking, revalidate leave approval, introduce traceable cancellation reversals and bounded/idempotent loan/repayment commands.
9. **Introduce migration/transaction discipline:** baseline schema variants, create reviewed migrations, fix precision/constraints/atomic audit and batch updates, and preserve reference IDs and history.
10. **Establish release and recovery evidence:** add consistent tooling/CI and synthetic security/browser checks; repair backup/restore completeness and instructions, rehearse recovery and wire job/security alerts before rollout.

Task order reflects risk; phase 0 characterization and a recoverable migration baseline accompany all state-changing implementation. No rebuild, infrastructure deployment or external communication has been performed by this audit.
