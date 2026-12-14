# Avemel Intranet functional baseline

Based on route layouts, server actions, domain services, README business rules, and `tests/engine.test.mts`. This is a code-level baseline. End-to-end role access and deployed behaviour remain unverified.

| Role | Feature | Expected behaviour | Test coverage | Risk |
|---|---|---|---|---|
| Staff | Sign-in, profile, password | Sign in by email or employee number; view/update own profile and change password. | Password and sign-in service tests; no route/action tests. | ID-number initial password path exists. |
| Staff | Attendance | Clock in once per day; location check only when enabled; view own attendance. | Geofence and clock-in service tests. | Location disabled pending HTTPS per README. |
| Staff | Leave | Request leave using own workdays, holidays, balances and required documents; view/cancel own requests. | Working-day, overlap, balance, cycle, accrual and cancellation tests. | UI/action authorization untested. |
| Staff | Loans | Request and view own loan; deductions follow approved schedule and affordability ceiling. | Loan schedule, rounding, recovery and ceiling service tests. | Role/action boundaries untested. |
| Staff | Documents | View permitted own files, upload allowed categories, acknowledge assigned documents. | No focused document permission/upload tests found. | Sensitive file access needs role-matrix verification. |
| Staff | Messages | Direct/group conversations; only members can read; mark read and withdraw own messages. | Membership, read state, validation, withdrawal and groups tested. | HTTP stream/API authorization not integration-tested. |
| Staff | Announcements and calendar | Read announcements/events and mark announcements read. | No focused tests found. | Display/expiry behaviour unverified. |
| Staff | Registration and take-on | Submit a registration for HR review; approved user completes staff take-on. | Registration lifecycle and take-on service tests. | End-to-end flow unverified. |
| Manager | Attendance and calendar | Review attendance register and leave calendar. | Clock rules tested; manager route access not tested. | Division-level scope unclear/unverified. |
| Manager | Leave approvals | Approve/decline requests; approval updates balance and attendance consistently. | Approval, duplicate prevention, cancellation and ledger rules tested. | Server-action authorization not tested. |
| Manager | Loans | Review requests and approve terms or decline; schedule/deductions recorded. | Core loan rules tested; manager decisions not route-tested. | Affordability policy boundaries need role-flow verification. |
| Manager | Staff and onboarding | Review registrations/take-on, manage staff, import CSV and file HR documents. | Registration, take-on and import parsing/apply service tests. | Broad manager access includes staff records/documents. |
| Manager | Announcements, events, messages | Publish announcements/events and use messaging. | Messaging service tested; announcement/event workflows untested. | Action authorization and validation coverage absent. |
| Admin | All manager workflows | Same back-office workflows as manager. | Domain service tests cover selected rules, not role matrix. | No comprehensive authorization tests. |
| Admin | Settings and balances | Change settings and run/import leave balances with audit records. | Accrual and balance rules tested; admin actions/import UI untested. | High-impact settings and balance actions lack route tests. |

## Coverage and first backend task

The single existing engine suite is database-backed and covers core leave, attendance, loan, registration, take-on, import, password and messaging rules. A separate demo-gate unit suite exists. No route-level authorization matrix or broad UI/end-to-end coverage was found. Confirmed expected rules above come from service code and README; unverified items are marked.

Recommended first backend task: add focused authorization tests for representative server actions and document endpoints across Staff, Manager and Admin, beginning with ownership checks and manager/admin boundaries. Preserve existing pilot flows while locking their current intended permissions.
