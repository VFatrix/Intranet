# Avemel Intranet

The internal staff app for Avemel Group — attendance, leave, staff documents,
loans and company communication, across both trading divisions (Avemel
Logistics and EAN Group).

It is two applications sharing one database:

- **The staff portal** (`/staff`) — mobile-first, built for a phone. Clock in
  and out, apply for leave, read announcements, open payslips and contracts,
  sign off warning letters, and ask for a loan or an advance.
- **The back office** (`/admin`) — for management and HR. Approve leave and
  loans, run the register, file documents, run the monthly accrual, post
  announcements and manage the company calendar.

---

**Deploying it?** See [DEPLOYMENT.md](DEPLOYMENT.md) — hosting, HTTPS, backups
and the go-live checklist.

## Getting started

```bash
npm install
cp .env.example .env.local     # then set SESSION_SECRET
```

### Running it with your real staff

```bash
npm run db:fresh        # divisions, leave types, public holidays, office site
npm run staff:import    # loads data/staff-import.csv
npm run dev
```

`data/staff-import.example.csv` shows the columns. The import matches on
employee number, so it can be re-run whenever payroll changes — existing people
are updated in place and keep their attendance, leave and documents. Temporary
passwords for newly created accounts are written to
`data/temporary-passwords.csv`; hand them out, then delete the file.

**Nothing under `data/` is committed.** Real names, salaries, identity numbers
and uploaded documents stay on the machine running the app and never enter
version control.

### Trying it with demonstration data

```bash
npm run db:reset        # a fictional 10-person company, fully populated
npm run dev
```

Everyone signs in with the password `avemel2026`:

| Sign in as | Sees |
| --- | --- |
| `aven@avemel.com` | Full administrator |
| `priya.reddy@avemel.com` | HR manager |
| `sipho.dlamini@avemel.com` | Operations manager |
| `thabo.molefe@avemel.com` | A staff member |

### Everything else

```bash
npm test               # the engine tests — accrual, leave, geofence, loans, import, take-on, messaging
npm run typecheck
npm run build
npm run leave:accrue   # runs the monthly accrual; put this on a schedule
```

---

## How it works

### Attendance

Staff clock themselves in and out from their phone. That is all it takes: open
the app, tap once.

**Recording where they are is switched off by default**, under **Settings →
Clock-in location**. Browsers only hand out a position over HTTPS, so on a plain
HTTP address the app would ask staff for a permission it could never use and
record nothing anyway. With it off, nobody is prompted, no position is stored,
and the register is simply who marked themselves present.

Everything needed for it is built and tested. Switch it on once the app is
served over HTTPS and your real sites are set, and it behaves as follows.

Two decisions worth knowing about:

- **Being off site never blocks a clock-in.** The position is recorded, flagged,
  and surfaced to HR on the dashboard and the register. Refusing the clock-in
  outright would strand anyone doing legitimate field work.
- **The device's own accuracy figure is added to the site radius before
  judging.** Somebody standing inside the building with a weak GPS lock is given
  the benefit of the doubt rather than being marked absent by a bad signal.

If location is denied or unavailable, the clock-in is still recorded — without a
position, and marked as such.

Set your real premises under Settings before switching it on. Standing at the
site and tapping **Use my current location** fills in the coordinates.

### Leave entitlement and the working week

Entitlement depends on which working week somebody is on, because a six-day
worker spends a day of leave on a Saturday and so needs more days to be away for
the same length of time:

| | Five-day week | Six-day week |
| --- | --- | --- |
| Annual leave | 15 days a year | 17 days a year |
| Sick leave | 30 days per rolling three-year cycle | 36 days per rolling three-year cycle |
| Family responsibility | 5 days a year | 5 days a year |

Every employee carries a **five- or six-day working week** on their record. It
decides two things at once: how much leave they accrue, and whether a Saturday
counts as a working day for them. A six-day worker taking Monday to Saturday off
is charged six days, and all six are written to the attendance register; a
five-day worker over the same dates is charged five. Sundays and public holidays
never count for either.

Set it per person on their record, or in bulk through the
`work_days_per_week` column in the staff import — blank means five.

Each employee also carries their **ordinary hours** — hours a day and hours a
week. The attendance register measures a day against them, and anything beyond
reads as overtime. Choosing the working week suggests the statutory hours (9 a
day over five days, 8 over six, capped at 45 a week either way), which can then
be edited; the form refuses more than 45 ordinary hours a week.

All of this is set per person on their record, or in bulk through the
`work_days_per_week`, `ordinary_hours_per_day` and `ordinary_hours_per_week`
columns in the staff import. Left blank, the week is five days and the hours
follow from it.

These figures are editable per leave type under **Settings**.

#### The rolling sick-leave cycle

Sick leave does not simply accumulate. It runs on a **rolling 36-month cycle**
measured from each employee's own start date, not the calendar — somebody who
joined in March is on a March-to-March cycle. Days accrue evenly across the
cycle, so 36 days over 36 months is one a month for a six-day worker.

When a cycle ends, whatever is unused is **forfeited** and a fresh entitlement
begins. The accrual run posts that forfeit to the ledger, dated at the rollover
and described in full, so a balance dropping is always explainable rather than
mysterious. It cannot happen twice for the same cycle, and never happens during
an employee's first one. Both the employee and the back office see the date the
current cycle ends.

Family responsibility leave works the same way on a twelve-month cycle.

### Leave

Staff complete a full leave form: type, dates, half days, reason, handover
arrangements, contact number, and any supporting documents. Sick leave of more
than two consecutive days cannot be submitted without a medical certificate
attached, and other document-bearing leave types require one every time.

Approving a request does three things at once — records the decision, deducts
the days from the ledger, and writes the dates onto the attendance register, so
the register and the leave calendar can never disagree. Cancelling reverses all
three.

Managers see, on the same screen as the decision: the employee's balance before
and after, their attendance over the last 90 days, and anyone else already
booked off over the same dates, with same-department clashes called out.

### Leave balances and accrual

**A balance is never stored.** It is always derived from a ledger, so every
number on screen traces back to the rows that produced it: days brought forward,
plus monthly accrual, less leave taken, plus or minus adjustments.

The monthly run:

- credits a twelfth of the employee's own annual entitlement for each completed
  month of service — 1.25 days a month on a five-day week, 1.4166… on a six-day.
  That fraction is deliberately **not** rounded on the way in: rounding it to
  two decimals would leave a six-day worker 0.04 days short over a year. Twelve
  months add back to exactly 17;
- pro-rates the month somebody joins or leaves, by calendar days employed;
- stops at the leave type's ceiling, trimming the credit to the room available
  rather than overshooting;
- **cannot double-credit.** A unique index on (employee, leave type, month)
  means firing the run twice changes nothing.

Run it from **Back office → Leave balances**, which also shows every month never
accrued and can catch them all up in one click, or from the command line with
`npm run leave:accrue` on a monthly schedule.

Rates, ceilings and rules are editable per leave type under Settings. Changes
apply from the next run onwards and never rewrite history.

### The take-on form

A new starter completes their own take-on form in the app — identity, contact,
next of kin, tax and UIF references, medical aid, banking, driving licence and
qualifications — and can photograph their ID and licence straight into it with
their phone.

- **They own it until they submit it.** A half-finished form saves without
  complaint, with a progress bar showing what is still outstanding, so nobody is
  trapped part-way through.
- **Submitting runs the checks**: every required answer present, a South African
  ID number that is actually thirteen digits, an account number that is digits,
  and the declaration ticked.
- **HR verifies or returns it.** Returning it needs a reason, which the employee
  sees. Verifying copies the date of birth, identity number, phone and next of
  kin onto their staff record, so the directory and the form cannot disagree.
- **Banking cannot be changed behind HR's back** — once submitted, the form is
  locked until HR reopens it.
- **Licence expiry dates feed the alerts.** For a logistics business a lapsed
  licence or PDP is an operational problem, so both appear on the dashboard and
  the take-on queue sixty days out.

Staff are prompted on their home screen until the form is done. **Back office →
Take-on forms** shows where everyone is: not started, in progress, waiting to be
checked, sent back, or verified.

### Importing staff from a spreadsheet

**Back office → Staff → Import from a file** takes a CSV and shows exactly what
it would do before anything is written: who would be created, which existing
records would change and in which fields (old value → new value), and which rows
cannot be imported and why. Only then is there an Apply button.

- **Matching is on employee number**, so re-uploading updates people in place and
  never touches their attendance, leave, documents or password.
- **A blank cell leaves the existing value alone** rather than wiping it, which
  makes a file containing only the columns you want to change a safe way to
  update in bulk.
- Bad rows — a duplicate employee number, a date that is not yyyy-mm-dd, more
  than 45 ordinary hours a week, an email already belonging to somebody else —
  are listed with the reason and left out. The rest still import.
- Newly created accounts hand back their temporary passwords on screen, once.
- Every upload is kept, with who loaded it and what it did.

The same code runs behind `npm run staff:import`, so the two routes cannot drift
apart. The command line also takes `--dry-run` to print the same comparison
without writing.

### Documents

Each employee has a repository holding their contract, letter of employment,
monthly payslips, sick notes, warning letters, acknowledgements of debt and
policies.

- Documents are **never served as static files.** Every download runs through an
  authorisation check, so a payslip cannot be reached by guessing a URL.
- Files are stored under an opaque generated name, so the original filename can
  never be used to traverse the filesystem.
- Warning letters, AODs and policies are flagged for **acknowledgement**. The
  employee is prompted until they sign, and the date and any comment are
  recorded — the proof of service you need if a warning is ever challenged.
- Warning letters can carry a **lapse date**, after which they stop counting
  towards an escalation.
- Disciplinary papers can be filed **back-office only**, invisible to the
  employee.

**Back office → HR documents** shows what is outstanding across the group:
acknowledgements not yet signed, active warnings, and anyone with no contract on
file.

### Loans and salary advances

Requests go from the staff app straight to management. The decision screen shows
an affordability check — basic pay, existing deductions, and the proposed
instalment against a ceiling of 33% of basic pay (adjustable in
`src/lib/loans.ts`).

Approving fixes the terms and **writes the full repayment schedule**, so every
deduction and its date is known from day one. Instalments fall on the last day
of each month to match payroll, and rounding is absorbed into the final
instalment so the schedule sums exactly. The loans page carries a per-month
deduction list for payroll to work from, and the loan settles itself once the
last instalment is recovered.

### The company calendar

One calendar carries approved and pending leave, public holidays, working
Saturdays, company events, training, deadlines, shutdowns, birthdays and work
anniversaries. Staff and management see the same picture.

**A working Saturday genuinely counts as a working day** — it is expected on the
attendance register, and leave taken on it is deducted like any weekday. This is
how a five-day department is called in for a month-end count; six-day staff work
Saturdays regardless, from their working week alone.

Birthdays and anniversaries are projected onto each year from the employee's own
record rather than stored as events, so they never need maintaining.

### Messages

Two-way messaging alongside the one-way announcements: direct conversations
between any two people, and named groups — a department, a division, an ad-hoc
team. Managers create groups, with one tap to add everyone in a division or
department; anybody can message anybody directly.

**Messages arrive live.** Each open tab holds a server-sent-events stream, and
the moment somebody sends a message the recipient's stream is nudged and their
view fetches what is new — no refresh, no polling by default. If a stream
cannot be kept open (a proxy that buffers, a phone network that drops idle
connections), the page falls back to checking every few seconds, and says so
in the corner. SSE rather than websockets because it is plain HTTP, survives
proxies and mobile networks well, and reconnects on its own.

Live delivery is an in-process event bus, which is all a single-server
deployment needs and which needs nothing extra to run. It is the one component
that would need replacing — with something like Redis pub/sub — if the app were
ever spread across several servers.

Every read and write checks membership; a conversation id in a URL is never
enough on its own, and a non-member sees a 404 rather than a locked page. A
sender can withdraw their own message, an administrator anybody's; the row
stays, blanked, so the thread keeps its shape. Unread counts badge the
Messages tab and the back-office sidebar.

### Announcements

Management post to all staff, with categories, pinning and an optional expiry.
Staff see an unread marker until they open each one, and management can see who
has opened it and who has not — which matters for a policy notice.

---

## Security and data protection

- Passwords use scrypt from the Node standard library with a per-password salt
  and a constant-time comparison.
- Session cookies are marked `secure` in production, so they only travel over
  HTTPS. **Serving the app over plain HTTP in production therefore leaves nobody
  able to stay signed in** — a login page that silently forgets you rather than
  an error. `ALLOW_INSECURE_COOKIES=true` lifts that for an internal address on
  a trusted network, and is deliberately awkward: this app carries identity
  numbers, salaries and bank details, all of which cross the network in the
  clear over HTTP.
- Sessions are httpOnly cookies, `secure` in production, expiring after 7 days;
  changing a password signs the account out everywhere.
- Sign-in accepts an email address **or an employee number** — much of the
  workforce is paid weekly and has no company mailbox, so the number on their
  payslip is the identifier they actually know. Accounts without a mailbox get
  an obviously unusable `@avemel.local` address rather than a plausible one.
- Every consequential action — approvals, document filings, balance
  adjustments, password resets, settings changes — is written to an audit trail,
  visible under Settings.
- Nobody can approve their own leave or their own loan, whatever their role.
- Staff can only ever reach their own records; the back office is gated by role
  on every route.

This app holds identity numbers, salaries, medical certificates and disciplinary
records. Under POPIA that is special personal information: keep the database
file and `data/uploads/` on encrypted storage, restrict who holds Administrator
access, back it up somewhere equally protected, and delete
`data/temporary-passwords.csv` once the passwords have been handed out.

---

## Built with

Next.js (App Router) and TypeScript, with SQLite through `better-sqlite3` — one
file, no database server to run or pay for. Tailwind CSS for styling. No
third-party service is contacted, so the app runs entirely on your own
infrastructure.

### Where things live

```
src/lib/          the engine — schema, leave, loans, attendance, geo, documents
src/app/staff/    the staff portal
src/app/admin/    the back office
src/components/   shared interface pieces
scripts/          seeding, bootstrap, CSV import, the accrual runner
tests/            engine tests
```

Business rules live in `src/lib/`, not in the pages, so they can be tested
directly and reused wherever they are needed.

### Hosting

There is no separate database to host: the app is one Node process and a
SQLite file beside it. That means one server with a disk that persists, which
rules out Vercel and anything else serverless — their filesystems are wiped
between requests, so the database and every uploaded payslip would vanish.

`docker compose up -d` brings up the app and Caddy, which obtains and renews an
HTTPS certificate on its own. [DEPLOYMENT.md](DEPLOYMENT.md) has the detail,
including the backup and restore scripts, both of which have been exercised end
to end.

### Moving off SQLite

SQLite comfortably handles a few hundred staff. If the group outgrows it,
`src/lib/db.ts` is the only file that opens a connection, and all SQL is plain —
the queries port to Postgres largely unchanged. Note that uploaded documents are
written to the local filesystem, so a move to multiple servers means moving
`data/uploads/` to object storage at the same time.

---

## Worth doing next

Deliberately left out, in roughly the order they would earn their keep:

1. **Excel files, not just CSV.** The importer reads CSV; an .xlsx would save
   the Save As step. It was left out deliberately — the maintained spreadsheet
   libraries are not on npm, and the versions that are carry unpatched
   advisories, which is not a trade worth making for one extra click.
2. **Turn location capture back on.** Built, tested and switched off pending
   HTTPS. Set your real premises under Settings, then flip the switch.
3. **Microsoft 365 sign-in.** Avemel already runs Microsoft 365. Entra ID
   single sign-on would remove a password for salaried staff, while wage staff
   keep signing in with their employee number.
4. **Notifications.** Leave and loan requests currently wait to be noticed.
   Email or WhatsApp on submission and decision would close that gap; the audit
   trail already records every event worth sending.
5. **Install it as a phone app.** A web app manifest and a service worker would
   let staff add it to their home screen and clock in with one tap, and would
   let a clock-in queue offline where signal is poor.
6. **Payroll export.** The monthly deduction list and leave-taken figures come
   out of this app but go into payroll by hand. A CSV in your payroll package's
   import format would remove the re-keying and the errors that come with it.
7. **Bulk payslip filing.** Payslips are filed one at a time. Dropping in a
   month's worth and matching them to employees by number would make it a
   five-minute job.
8. **Photo on clock-in.** Where geolocation alone is not enough assurance, a
   selfie captured at clock-in is the usual next control.
9. **Overtime and working-Saturday time off in lieu.** The register already
   captures hours worked; turning those into an overtime claim or a TOIL balance
   is a small step from here.
10. **Leave carry-over rules.** Annual leave currently accrues to a ceiling.
   Most policies also forfeit or cap what carries into a new leave cycle — the
   ledger already has a `FORFEIT` entry type waiting for it.
11. **Onboarding and offboarding checklists.** New starters and leavers both
   involve a repeatable list of tasks with owners. The document repository and
   staff record are already there to hang it on.
12. **Reporting.** Absence trends by division, Monday-and-Friday sick leave
    patterns, leave liability at year end, and the employment-equity figures
    that have to be reported anyway.
