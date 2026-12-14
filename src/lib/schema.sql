-- Avemel intranet schema.
-- Applied idempotently at startup by src/lib/db.ts.

PRAGMA foreign_keys = ON;

-- ---------------------------------------------------------------------------
-- Company structure
-- ---------------------------------------------------------------------------

-- Avemel Group operates through more than one trading entity. Every employee
-- belongs to exactly one, which is what payroll, reporting and approval
-- routing key off.
CREATE TABLE IF NOT EXISTS divisions (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  code        TEXT    NOT NULL UNIQUE,                      -- e.g. AVE, EAN
  name        TEXT    NOT NULL,                             -- trading name
  legal_name  TEXT    NOT NULL DEFAULT '',                  -- registered entity
  colour      TEXT    NOT NULL DEFAULT '#0f766e',
  active      INTEGER NOT NULL DEFAULT 1,
  sort_order  INTEGER NOT NULL DEFAULT 0
);

-- ---------------------------------------------------------------------------
-- People
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS users (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  employee_number   TEXT    NOT NULL UNIQUE,
  first_name        TEXT    NOT NULL,
  last_name         TEXT    NOT NULL,
  email             TEXT    NOT NULL UNIQUE,
  password_hash     TEXT    NOT NULL,
  must_change_password INTEGER NOT NULL DEFAULT 0 CHECK (must_change_password IN (0, 1)),
  role              TEXT    NOT NULL DEFAULT 'STAFF'
                            CHECK (role IN ('STAFF', 'MANAGER', 'ADMIN')),
  division_id       INTEGER REFERENCES divisions(id) ON DELETE SET NULL,
  -- Wage staff are paid weekly and have no monthly basic; salaried staff do.
  pay_basis         TEXT    NOT NULL DEFAULT 'MONTHLY'
                            CHECK (pay_basis IN ('MONTHLY', 'WEEKLY', 'HOURLY')),
  -- Five- or six-day working week. This decides both the employee's leave
  -- entitlement and whether a Saturday counts as a working day for them.
  work_days_per_week INTEGER NOT NULL DEFAULT 5
                            CHECK (work_days_per_week IN (5, 6)),
  -- Ordinary hours of work, against which the register measures a day and
  -- anything beyond it reads as overtime.
  ordinary_hours_per_day  REAL NOT NULL DEFAULT 9,
  ordinary_hours_per_week REAL NOT NULL DEFAULT 45,
  job_title         TEXT    NOT NULL DEFAULT '',
  department        TEXT    NOT NULL DEFAULT '',
  manager_id        INTEGER REFERENCES users(id) ON DELETE SET NULL,
  phone             TEXT    NOT NULL DEFAULT '',
  date_of_birth     TEXT,                                   -- drives the birthday calendar
  id_number         TEXT    NOT NULL DEFAULT '',
  emergency_contact_name  TEXT NOT NULL DEFAULT '',
  emergency_contact_phone TEXT NOT NULL DEFAULT '',
  -- Monthly basic pay, used to sanity-check loan and advance affordability.
  basic_salary      REAL    NOT NULL DEFAULT 0,
  probation_end_date TEXT,
  start_date        TEXT    NOT NULL,                       -- ISO yyyy-mm-dd
  end_date          TEXT,                                   -- set when someone leaves
  employment_type   TEXT    NOT NULL DEFAULT 'PERMANENT'
                            CHECK (employment_type IN ('PERMANENT', 'FIXED_TERM', 'PART_TIME', 'CONTRACTOR', 'INTERN')),
  status            TEXT    NOT NULL DEFAULT 'ACTIVE'
                            CHECK (status IN ('ACTIVE', 'ON_NOTICE', 'TERMINATED')),
  created_at        TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_users_status   ON users(status);
CREATE INDEX IF NOT EXISTS idx_users_division ON users(division_id);
CREATE INDEX IF NOT EXISTS idx_users_manager ON users(manager_id);

CREATE TABLE IF NOT EXISTS sessions (
  id          TEXT    PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now')),
  expires_at  TEXT    NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

-- ---------------------------------------------------------------------------
-- Attendance register
-- ---------------------------------------------------------------------------

-- Sites staff may clock in from. A clock-in is compared against every active
-- site and matched to the nearest one within its radius.
CREATE TABLE IF NOT EXISTS office_locations (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  name           TEXT    NOT NULL,
  address        TEXT    NOT NULL DEFAULT '',
  latitude       REAL    NOT NULL,
  longitude      REAL    NOT NULL,
  radius_metres  INTEGER NOT NULL DEFAULT 200,
  active         INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS attendance (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  work_date     TEXT    NOT NULL,                           -- ISO yyyy-mm-dd
  status        TEXT    NOT NULL
                        CHECK (status IN ('PRESENT', 'REMOTE', 'LEAVE', 'SICK', 'ABSENT', 'PUBLIC_HOLIDAY')),
  clock_in      TEXT,                                       -- HH:MM
  clock_out     TEXT,                                       -- HH:MM
  hours_worked  REAL    NOT NULL DEFAULT 0,
  notes         TEXT    NOT NULL DEFAULT '',
  -- Who marked it: the employee themselves, an admin, or the leave workflow.
  source        TEXT    NOT NULL DEFAULT 'SELF'
                        CHECK (source IN ('SELF', 'ADMIN', 'SYSTEM')),

  -- Geolocation captured by the browser at the moment of clocking.
  clock_in_lat        REAL,
  clock_in_lng        REAL,
  clock_in_accuracy   REAL,                                 -- metres reported by the device
  clock_in_location_id INTEGER REFERENCES office_locations(id) ON DELETE SET NULL,
  clock_in_distance   REAL,                                 -- metres from that site
  clock_in_in_fence   INTEGER,                              -- 1 on site, 0 off site, NULL unknown
  clock_out_lat       REAL,
  clock_out_lng       REAL,
  clock_out_accuracy  REAL,
  clock_out_distance  REAL,
  clock_out_in_fence  INTEGER,
  -- Set when someone clocks in off site; admin can accept or query it.
  location_flag_note  TEXT NOT NULL DEFAULT '',

  marked_by     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at    TEXT    NOT NULL DEFAULT (datetime('now')),
  updated_at    TEXT    NOT NULL DEFAULT (datetime('now')),
  UNIQUE (user_id, work_date)
);

CREATE INDEX IF NOT EXISTS idx_attendance_date ON attendance(work_date);

-- ---------------------------------------------------------------------------
-- Leave
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS leave_types (
  id                      INTEGER PRIMARY KEY AUTOINCREMENT,
  code                    TEXT    NOT NULL UNIQUE,
  name                    TEXT    NOT NULL,
  description             TEXT    NOT NULL DEFAULT '',
  -- Days a year, stated separately for the two working weeks: somebody on a
  -- six-day week uses a day of leave for a Saturday, so they need more of them
  -- to be off for the same length of time. Monthly accrual is a twelfth of
  -- whichever figure applies to the employee.
  entitlement_days_5day   REAL    NOT NULL DEFAULT 0,
  entitlement_days_6day   REAL    NOT NULL DEFAULT 0,
  -- Hard ceiling on the balance (0 = uncapped). Accrual stops at the cap.
  max_balance_5day        REAL    NOT NULL DEFAULT 0,
  max_balance_6day        REAL    NOT NULL DEFAULT 0,
  -- Length of the entitlement cycle in months. Sick leave runs on a rolling
  -- 36-month cycle: at the end of one, whatever is left is forfeited and a
  -- fresh entitlement begins. 0 means the balance simply carries on.
  cycle_months            INTEGER NOT NULL DEFAULT 0,
  -- How long an unused day may be carried before it falls away, in months
  -- (0 = for ever). Annual leave carries over rather than forfeiting at the
  -- end of a cycle, but not indefinitely: days unused for longer than this
  -- expire. Leave is consumed oldest first, so it is always the oldest days
  -- that go.
  carry_over_months       INTEGER NOT NULL DEFAULT 0,
  -- Allowed to go negative? (e.g. advancing annual leave against future accrual)
  allow_negative          INTEGER NOT NULL DEFAULT 0,
  requires_document       INTEGER NOT NULL DEFAULT 0,       -- e.g. sick note
  is_paid                 INTEGER NOT NULL DEFAULT 1,
  colour                  TEXT    NOT NULL DEFAULT '#0f766e',
  active                  INTEGER NOT NULL DEFAULT 1,
  sort_order              INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS leave_requests (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  reference         TEXT    NOT NULL UNIQUE,                -- human-friendly, e.g. LR-2026-0007
  user_id           INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  leave_type_id     INTEGER NOT NULL REFERENCES leave_types(id),
  start_date        TEXT    NOT NULL,
  end_date          TEXT    NOT NULL,
  half_day_start    INTEGER NOT NULL DEFAULT 0,
  half_day_end      INTEGER NOT NULL DEFAULT 0,
  working_days      REAL    NOT NULL,                       -- computed, excludes weekends + public holidays
  reason            TEXT    NOT NULL DEFAULT '',
  handover_notes    TEXT    NOT NULL DEFAULT '',
  contact_number    TEXT    NOT NULL DEFAULT '',
  status            TEXT    NOT NULL DEFAULT 'PENDING'
                            CHECK (status IN ('PENDING', 'APPROVED', 'DECLINED', 'CANCELLED')),
  decided_by        INTEGER REFERENCES users(id) ON DELETE SET NULL,
  decided_at        TEXT,
  decision_note     TEXT    NOT NULL DEFAULT '',
  created_at        TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_leave_user   ON leave_requests(user_id);
CREATE INDEX IF NOT EXISTS idx_leave_status ON leave_requests(status);
CREATE INDEX IF NOT EXISTS idx_leave_dates  ON leave_requests(start_date, end_date);

-- Every movement in a leave balance is a ledger row, so a balance is always
-- explainable: opening balance + accruals - leave taken +/- adjustments.
CREATE TABLE IF NOT EXISTS leave_ledger (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  leave_type_id   INTEGER NOT NULL REFERENCES leave_types(id),
  entry_type      TEXT    NOT NULL
                          CHECK (entry_type IN ('OPENING', 'ACCRUAL', 'TAKEN', 'ADJUSTMENT', 'FORFEIT')),
  -- Positive adds to the balance, negative subtracts.
  days            REAL    NOT NULL,
  effective_date  TEXT    NOT NULL,                         -- ISO yyyy-mm-dd
  -- Accrual period, so a month can never be accrued twice: 'yyyy-mm'.
  period          TEXT,
  description     TEXT    NOT NULL DEFAULT '',
  leave_request_id INTEGER REFERENCES leave_requests(id) ON DELETE CASCADE,
  created_by      INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at      TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_ledger_user ON leave_ledger(user_id, leave_type_id);

-- Guarantees the monthly accrual run is idempotent: one ACCRUAL row per
-- employee, per leave type, per month, no matter how often the run is fired.
CREATE UNIQUE INDEX IF NOT EXISTS uq_ledger_accrual
  ON leave_ledger(user_id, leave_type_id, period)
  WHERE entry_type = 'ACCRUAL';

-- A cancellation posts a compensating ADJUSTMENT and links it to the TAKEN
-- entry it reverses. One reversal per original movement prevents double credit.
CREATE TABLE IF NOT EXISTS leave_ledger_reversals (
  reversal_ledger_id INTEGER PRIMARY KEY REFERENCES leave_ledger(id) ON DELETE CASCADE,
  original_ledger_id INTEGER NOT NULL UNIQUE REFERENCES leave_ledger(id) ON DELETE CASCADE,
  CHECK (reversal_ledger_id != original_ledger_id)
);

-- Record which dated credit lots each new debit consumes. The batch row also
-- records a deficit when negative leave exceeds the credits held at the time.
CREATE TABLE IF NOT EXISTS leave_ledger_allocation_batches (
  debit_ledger_id INTEGER PRIMARY KEY REFERENCES leave_ledger(id) ON DELETE CASCADE,
  unallocated_days REAL NOT NULL DEFAULT 0 CHECK (unallocated_days >= 0)
);

CREATE TABLE IF NOT EXISTS leave_ledger_allocations (
  debit_ledger_id INTEGER NOT NULL REFERENCES leave_ledger_allocation_batches(debit_ledger_id) ON DELETE CASCADE,
  credit_ledger_id INTEGER NOT NULL REFERENCES leave_ledger(id) ON DELETE RESTRICT,
  days REAL NOT NULL CHECK (days > 0),
  PRIMARY KEY (debit_ledger_id, credit_ledger_id),
  CHECK (debit_ledger_id != credit_ledger_id)
);

-- Preserve the complete attendance row before leave approval overwrites it.
-- NULL original_row means approval created the attendance row.
CREATE TABLE IF NOT EXISTS leave_attendance_snapshots (
  leave_request_id INTEGER NOT NULL REFERENCES leave_requests(id) ON DELETE CASCADE,
  work_date TEXT NOT NULL,
  original_row TEXT,
  applied_row TEXT NOT NULL,
  PRIMARY KEY (leave_request_id, work_date)
);

CREATE TABLE IF NOT EXISTS public_holidays (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  date    TEXT NOT NULL UNIQUE,                             -- ISO yyyy-mm-dd
  name    TEXT NOT NULL
);

-- ---------------------------------------------------------------------------
-- Staff loans and salary advances
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS loans (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  reference           TEXT    NOT NULL UNIQUE,              -- e.g. LN-2026-0003
  user_id             INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind                TEXT    NOT NULL DEFAULT 'LOAN'
                              CHECK (kind IN ('LOAN', 'SALARY_ADVANCE')),
  amount_requested    REAL    NOT NULL,
  amount_approved     REAL,
  reason              TEXT    NOT NULL DEFAULT '',
  -- Repaid over this many monthly payroll deductions.
  repayment_months    INTEGER NOT NULL DEFAULT 1,
  -- Flat annual interest, as a percentage. 0 for interest-free staff loans.
  interest_rate       REAL    NOT NULL DEFAULT 0,
  monthly_instalment  REAL,
  total_repayable     REAL,
  first_deduction_date TEXT,
  status              TEXT    NOT NULL DEFAULT 'PENDING'
                              CHECK (status IN ('PENDING', 'APPROVED', 'DECLINED', 'ACTIVE', 'SETTLED', 'CANCELLED')),
  decided_by          INTEGER REFERENCES users(id) ON DELETE SET NULL,
  decided_at          TEXT,
  decision_note       TEXT    NOT NULL DEFAULT '',
  created_at          TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_loans_user   ON loans(user_id);
CREATE INDEX IF NOT EXISTS idx_loans_status ON loans(status);

-- The repayment schedule, generated on approval: one row per payroll deduction.
CREATE TABLE IF NOT EXISTS loan_repayments (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  loan_id       INTEGER NOT NULL REFERENCES loans(id) ON DELETE CASCADE,
  instalment_no INTEGER NOT NULL,
  due_date      TEXT    NOT NULL,
  amount_due    REAL    NOT NULL,
  amount_paid   REAL    NOT NULL DEFAULT 0,
  paid_at       TEXT,
  status        TEXT    NOT NULL DEFAULT 'SCHEDULED'
                        CHECK (status IN ('SCHEDULED', 'PAID', 'PARTIAL', 'MISSED', 'WAIVED')),
  note          TEXT    NOT NULL DEFAULT '',
  recorded_by   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  UNIQUE (loan_id, instalment_no)
);

CREATE INDEX IF NOT EXISTS idx_repayments_loan ON loan_repayments(loan_id);

-- ---------------------------------------------------------------------------
-- Company calendar — working Saturdays, events, training, deadlines.
-- Birthdays and employment anniversaries are derived from users, not stored.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS company_events (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  title        TEXT    NOT NULL,
  description  TEXT    NOT NULL DEFAULT '',
  event_date   TEXT    NOT NULL,                            -- ISO yyyy-mm-dd
  end_date     TEXT,                                        -- for multi-day events
  start_time   TEXT    NOT NULL DEFAULT '',                 -- HH:MM, optional
  end_time     TEXT    NOT NULL DEFAULT '',
  event_type   TEXT    NOT NULL DEFAULT 'COMPANY_EVENT'
                       CHECK (event_type IN ('WORKING_SATURDAY', 'COMPANY_EVENT', 'TRAINING',
                                             'DEADLINE', 'SHUTDOWN', 'OTHER')),
  -- A working Saturday counts as a working day for leave and attendance.
  counts_as_working_day INTEGER NOT NULL DEFAULT 0,
  department   TEXT    NOT NULL DEFAULT '',                 -- blank = whole company
  colour       TEXT    NOT NULL DEFAULT '#7c3aed',
  created_by   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at   TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_events_date ON company_events(event_date);

-- ---------------------------------------------------------------------------
-- Document repository
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS documents (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category        TEXT    NOT NULL
                          CHECK (category IN ('CONTRACT', 'EMPLOYMENT_LETTER', 'PAYSLIP', 'ID_DOCUMENT',
                                              'CERTIFICATE', 'SICK_NOTE', 'LEAVE_FORM', 'WARNING_LETTER',
                                              'AOD', 'POLICY', 'DISCIPLINARY', 'TAKE_ON_FORM', 'OTHER')),
  -- Set when the file is supporting evidence for a leave request
  -- (a completed leave form or a sick note).
  leave_request_id INTEGER REFERENCES leave_requests(id) ON DELETE CASCADE,
  loan_id          INTEGER REFERENCES loans(id) ON DELETE CASCADE,
  title           TEXT    NOT NULL,
  original_name   TEXT    NOT NULL,
  stored_name     TEXT    NOT NULL UNIQUE,                  -- opaque name on disk
  mime_type       TEXT    NOT NULL,
  size_bytes      INTEGER NOT NULL,
  -- Payslips are filed by pay period; other categories leave these null.
  period_year     INTEGER,
  period_month    INTEGER,
  -- Staff can always see their own contract/letter/payslips. Confidential
  -- documents (e.g. disciplinary records) stay admin-only.
  staff_visible   INTEGER NOT NULL DEFAULT 1,
  -- Warning letters, AODs and policies need proof the employee saw them.
  requires_acknowledgement INTEGER NOT NULL DEFAULT 0,
  acknowledged_at TEXT,
  acknowledgement_note TEXT NOT NULL DEFAULT '',
  -- Free-text context: the incident behind a warning, the terms of an AOD.
  notes           TEXT    NOT NULL DEFAULT '',
  -- Warning letters lapse; after this date the warning is no longer active.
  valid_until     TEXT,
  uploaded_by     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  uploaded_at     TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_documents_user  ON documents(user_id, category);
CREATE INDEX IF NOT EXISTS idx_documents_leave ON documents(leave_request_id);

-- ---------------------------------------------------------------------------
-- Company announcements
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS announcements (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  title         TEXT    NOT NULL,
  body          TEXT    NOT NULL,
  category      TEXT    NOT NULL DEFAULT 'GENERAL'
                        CHECK (category IN ('GENERAL', 'HR', 'POLICY', 'EVENT', 'URGENT', 'IT')),
  pinned        INTEGER NOT NULL DEFAULT 0,
  author_id     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  published_at  TEXT    NOT NULL DEFAULT (datetime('now')),
  expires_at    TEXT,
  created_at    TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_announcements_published ON announcements(published_at DESC);

CREATE TABLE IF NOT EXISTS announcement_reads (
  announcement_id INTEGER NOT NULL REFERENCES announcements(id) ON DELETE CASCADE,
  user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  read_at         TEXT    NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (announcement_id, user_id)
);


-- ---------------------------------------------------------------------------
-- Company-wide settings, as simple key/value pairs so a new switch does not
-- need a schema change.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS app_settings (
  key         TEXT PRIMARY KEY,
  value       TEXT NOT NULL,
  updated_at  TEXT NOT NULL DEFAULT (datetime('now')),
  updated_by  INTEGER REFERENCES users(id) ON DELETE SET NULL
);

-- ---------------------------------------------------------------------------
-- Employee take-on (new engagement form)
--
-- The details a new starter fills in for themselves: identity, contact, next
-- of kin, statutory numbers, banking and licences. Kept apart from `users`
-- because it is sensitive, changes on a different rhythm, and is owned by the
-- employee until HR verifies it.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS employee_details (
  user_id                 INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,

  -- Identity
  full_names              TEXT NOT NULL DEFAULT '',   -- as they appear on the ID
  preferred_name          TEXT NOT NULL DEFAULT '',
  id_type                 TEXT NOT NULL DEFAULT 'SA_ID'
                               CHECK (id_type IN ('SA_ID', 'PASSPORT', 'ASYLUM', 'OTHER')),
  id_number               TEXT NOT NULL DEFAULT '',
  passport_country        TEXT NOT NULL DEFAULT '',
  date_of_birth           TEXT,
  gender                  TEXT NOT NULL DEFAULT '',
  nationality             TEXT NOT NULL DEFAULT '',
  marital_status          TEXT NOT NULL DEFAULT '',
  home_language           TEXT NOT NULL DEFAULT '',

  -- Contact
  cell_number             TEXT NOT NULL DEFAULT '',
  alternate_number        TEXT NOT NULL DEFAULT '',
  personal_email          TEXT NOT NULL DEFAULT '',
  physical_address        TEXT NOT NULL DEFAULT '',
  postal_address          TEXT NOT NULL DEFAULT '',

  -- Next of kin
  kin_name                TEXT NOT NULL DEFAULT '',
  kin_relationship        TEXT NOT NULL DEFAULT '',
  kin_phone               TEXT NOT NULL DEFAULT '',
  kin_alternate_phone     TEXT NOT NULL DEFAULT '',

  -- Statutory and payroll
  tax_number              TEXT NOT NULL DEFAULT '',
  uif_reference           TEXT NOT NULL DEFAULT '',
  medical_aid_scheme      TEXT NOT NULL DEFAULT '',
  medical_aid_number      TEXT NOT NULL DEFAULT '',
  medical_aid_main_member TEXT NOT NULL DEFAULT '',
  provident_fund_number   TEXT NOT NULL DEFAULT '',

  -- Banking, for the salary payment
  bank_name               TEXT NOT NULL DEFAULT '',
  bank_branch_code        TEXT NOT NULL DEFAULT '',
  bank_account_number     TEXT NOT NULL DEFAULT '',
  bank_account_type       TEXT NOT NULL DEFAULT '',
  bank_account_holder     TEXT NOT NULL DEFAULT '',

  -- Licences. A logistics business lives or dies by these staying current, so
  -- the expiry dates feed the same alerts as probation and contract ends.
  drivers_licence_code    TEXT NOT NULL DEFAULT '',
  drivers_licence_expiry  TEXT,
  pdp_expiry              TEXT,                       -- professional driving permit

  -- Background
  highest_qualification   TEXT NOT NULL DEFAULT '',
  other_skills            TEXT NOT NULL DEFAULT '',

  -- Workflow. The employee owns the form until they submit it; HR then
  -- verifies it or returns it for correction.
  status                  TEXT NOT NULL DEFAULT 'DRAFT'
                               CHECK (status IN ('DRAFT', 'SUBMITTED', 'VERIFIED', 'RETURNED')),
  declaration_accepted    INTEGER NOT NULL DEFAULT 0,
  submitted_at            TEXT,
  verified_at             TEXT,
  verified_by             INTEGER REFERENCES users(id) ON DELETE SET NULL,
  review_note             TEXT NOT NULL DEFAULT '',
  updated_at              TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_details_status ON employee_details(status);

-- ---------------------------------------------------------------------------
-- Staff spreadsheet uploads
--
-- An upload is parsed and held here so it can be previewed before anything is
-- written, and so there is a record afterwards of what was loaded and by whom.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS staff_import_batches (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  filename      TEXT    NOT NULL,
  uploaded_by   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  uploaded_at   TEXT    NOT NULL DEFAULT (datetime('now')),
  row_count     INTEGER NOT NULL DEFAULT 0,
  payload       TEXT    NOT NULL,                     -- the parsed rows, as JSON
  status        TEXT    NOT NULL DEFAULT 'PENDING'
                        CHECK (status IN ('PENDING', 'APPLIED', 'DISCARDED')),
  applied_at    TEXT,
  applied_by    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  summary       TEXT    NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_import_status ON staff_import_batches(status);


-- ---------------------------------------------------------------------------
-- Messaging
--
-- Direct messages between two people and group conversations with any
-- number. Announcements stay as they are for one-way broadcast; this is the
-- two-way channel.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS conversations (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  kind             TEXT    NOT NULL CHECK (kind IN ('DIRECT', 'GROUP')),
  title            TEXT    NOT NULL DEFAULT '',                -- groups only; DMs take the other person's name
  created_by       INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at       TEXT    NOT NULL DEFAULT (datetime('now')),
  -- Denormalised so the conversation list sorts without scanning messages.
  last_message_at  TEXT,
  last_message_id  INTEGER
);

CREATE INDEX IF NOT EXISTS idx_conversations_recent ON conversations(last_message_at DESC);

CREATE TABLE IF NOT EXISTS conversation_members (
  conversation_id  INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  user_id          INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  joined_at        TEXT    NOT NULL DEFAULT (datetime('now')),
  -- Everything after this is unread for them.
  last_read_at     TEXT    NOT NULL DEFAULT '1970-01-01 00:00:00',
  muted            INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (conversation_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_members_user ON conversation_members(user_id);

CREATE TABLE IF NOT EXISTS messages (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  conversation_id  INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  sender_id        INTEGER REFERENCES users(id) ON DELETE SET NULL,
  body             TEXT    NOT NULL,
  created_at       TEXT    NOT NULL DEFAULT (datetime('now')),
  -- Soft delete: the row stays so the thread keeps its shape and the audit
  -- trail keeps its meaning; the body is blanked.
  deleted_at       TEXT
);

CREATE INDEX IF NOT EXISTS idx_messages_conversation ON messages(conversation_id, id);

-- ---------------------------------------------------------------------------
-- Self-registration — a new starter's take-on form, filled in before they
-- have an account.
--
-- Nobody registers themselves into the staff table. What they send lands here
-- and stays here, invisible to the rest of the app, until an administrator
-- approves it. Only then is a user account created, with the terms of
-- employment — employee number, division, working week, pay — set by the
-- administrator, never by the applicant. The columns mirror employee_details
-- so an approved registration becomes their verified take-on form as it
-- stands, without re-keying.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS registrations (
  id                      INTEGER PRIMARY KEY AUTOINCREMENT,

  -- Who they say they are, and how they will sign in once approved.
  first_name              TEXT NOT NULL,
  last_name               TEXT NOT NULL,
  email                   TEXT NOT NULL,
  -- Chosen by the applicant at registration and never stored in the clear.
  -- Carried onto the user account at approval, so the first sign-in works
  -- with the password they already chose.
  password_hash           TEXT NOT NULL,
  division_id             INTEGER REFERENCES divisions(id) ON DELETE SET NULL,
  -- What they say they were hired to do and when they started. Both are
  -- claims, not terms: the administrator sets the real ones on approval.
  claimed_job_title       TEXT NOT NULL DEFAULT '',
  claimed_start_date      TEXT,
  claimed_department      TEXT NOT NULL DEFAULT '',
  message                 TEXT NOT NULL DEFAULT '',   -- anything else they want HR to know

  -- The take-on answers, column for column as employee_details holds them.
  full_names              TEXT NOT NULL DEFAULT '',
  preferred_name          TEXT NOT NULL DEFAULT '',
  id_type                 TEXT NOT NULL DEFAULT 'SA_ID'
                               CHECK (id_type IN ('SA_ID', 'PASSPORT', 'ASYLUM', 'OTHER')),
  id_number               TEXT NOT NULL DEFAULT '',
  passport_country        TEXT NOT NULL DEFAULT '',
  date_of_birth           TEXT,
  gender                  TEXT NOT NULL DEFAULT '',
  nationality             TEXT NOT NULL DEFAULT '',
  marital_status          TEXT NOT NULL DEFAULT '',
  home_language           TEXT NOT NULL DEFAULT '',
  cell_number             TEXT NOT NULL DEFAULT '',
  alternate_number        TEXT NOT NULL DEFAULT '',
  personal_email          TEXT NOT NULL DEFAULT '',
  physical_address        TEXT NOT NULL DEFAULT '',
  postal_address          TEXT NOT NULL DEFAULT '',
  kin_name                TEXT NOT NULL DEFAULT '',
  kin_relationship        TEXT NOT NULL DEFAULT '',
  kin_phone               TEXT NOT NULL DEFAULT '',
  kin_alternate_phone     TEXT NOT NULL DEFAULT '',
  tax_number              TEXT NOT NULL DEFAULT '',
  uif_reference           TEXT NOT NULL DEFAULT '',
  medical_aid_scheme      TEXT NOT NULL DEFAULT '',
  medical_aid_number      TEXT NOT NULL DEFAULT '',
  medical_aid_main_member TEXT NOT NULL DEFAULT '',
  provident_fund_number   TEXT NOT NULL DEFAULT '',
  bank_name               TEXT NOT NULL DEFAULT '',
  bank_branch_code        TEXT NOT NULL DEFAULT '',
  bank_account_number     TEXT NOT NULL DEFAULT '',
  bank_account_type       TEXT NOT NULL DEFAULT '',
  bank_account_holder     TEXT NOT NULL DEFAULT '',
  drivers_licence_code    TEXT NOT NULL DEFAULT '',
  drivers_licence_expiry  TEXT,
  pdp_expiry              TEXT,
  highest_qualification   TEXT NOT NULL DEFAULT '',
  other_skills            TEXT NOT NULL DEFAULT '',
  declaration_accepted    INTEGER NOT NULL DEFAULT 0,

  -- Workflow.
  status                  TEXT NOT NULL DEFAULT 'PENDING'
                               CHECK (status IN ('PENDING', 'APPROVED', 'DECLINED')),
  review_note             TEXT NOT NULL DEFAULT '',
  reviewed_by             INTEGER REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at             TEXT,
  -- The account created when this was approved.
  user_id                 INTEGER REFERENCES users(id) ON DELETE SET NULL,
  -- A one-way hash of the sender's address, used only to slow down somebody
  -- filling the queue with rubbish. Never displayed, never reversed.
  source_hash             TEXT NOT NULL DEFAULT '',
  created_at              TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_registrations_status ON registrations(status, created_at DESC);

-- ---------------------------------------------------------------------------
-- Audit trail — HR actions need to be attributable after the fact.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS audit_log (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_id    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  action      TEXT    NOT NULL,
  entity      TEXT    NOT NULL,
  entity_id   TEXT    NOT NULL DEFAULT '',
  detail      TEXT    NOT NULL DEFAULT '',
  created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_log(created_at DESC);

-- Failed sign-in counters are keyed by an account id or one-way identifier hash.
-- Entries expire with the attempt window and are capped in application code.
CREATE TABLE IF NOT EXISTS login_throttle (
  identifier_key TEXT PRIMARY KEY,
  failures       INTEGER NOT NULL,
  window_started INTEGER NOT NULL,
  locked_until   INTEGER,
  updated_at     INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_login_throttle_updated ON login_throttle(updated_at);
