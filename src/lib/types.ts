export type Role = "STAFF" | "MANAGER" | "ADMIN";

export type AttendanceStatus =
  | "PRESENT"
  | "REMOTE"
  | "LEAVE"
  | "SICK"
  | "ABSENT"
  | "PUBLIC_HOLIDAY";

export type LeaveStatus = "PENDING" | "APPROVED" | "DECLINED" | "CANCELLED";

export type DocumentCategory =
  | "CONTRACT"
  | "EMPLOYMENT_LETTER"
  | "PAYSLIP"
  | "ID_DOCUMENT"
  | "CERTIFICATE"
  | "SICK_NOTE"
  | "LEAVE_FORM"
  | "WARNING_LETTER"
  | "AOD"
  | "POLICY"
  | "DISCIPLINARY"
  | "TAKE_ON_FORM"
  | "OTHER";

export type AnnouncementCategory = "GENERAL" | "HR" | "POLICY" | "EVENT" | "URGENT" | "IT";

export interface Division {
  id: number;
  code: string;
  name: string;
  legal_name: string;
  colour: string;
  active: number;
  sort_order: number;
}

export interface User {
  id: number;
  employee_number: string;
  first_name: string;
  last_name: string;
  email: string;
  must_change_password: number;
  role: Role;
  division_id: number | null;
  pay_basis: "MONTHLY" | "WEEKLY" | "HOURLY";
  work_days_per_week: 5 | 6;
  /** Weekday codes they are off, e.g. "SAT,SUN". Blank means not recorded. */
  rest_days: string;
  /** 1 when they work a rotating roster and have no set days off. */
  works_roster: number;
  /** Personally agreed annual leave days a year; 0 = the standard for their week. */
  annual_leave_days: number;
  ordinary_hours_per_day: number;
  ordinary_hours_per_week: number;
  job_title: string;
  department: string;
  manager_id: number | null;
  phone: string;
  date_of_birth: string | null;
  id_number: string;
  emergency_contact_name: string;
  emergency_contact_phone: string;
  basic_salary: number;
  probation_end_date: string | null;
  start_date: string;
  end_date: string | null;
  employment_type: string;
  status: "ACTIVE" | "ON_NOTICE" | "TERMINATED";
  created_at: string;
}

export interface LeaveType {
  id: number;
  code: string;
  name: string;
  description: string;
  entitlement_days_5day: number;
  entitlement_days_6day: number;
  max_balance_5day: number;
  max_balance_6day: number;
  cycle_months: number;
  /** Months a day may go unused before it expires (0 = carried indefinitely). */
  carry_over_months: number;
  allow_negative: number;
  requires_document: number;
  is_paid: number;
  colour: string;
  active: number;
  sort_order: number;
}

export interface LeaveRequest {
  id: number;
  reference: string;
  user_id: number;
  leave_type_id: number;
  start_date: string;
  end_date: string;
  half_day_start: number;
  half_day_end: number;
  working_days: number;
  reason: string;
  handover_notes: string;
  contact_number: string;
  status: LeaveStatus;
  decided_by: number | null;
  decided_at: string | null;
  decision_note: string;
  created_at: string;
}

export interface AttendanceRow {
  id: number;
  user_id: number;
  work_date: string;
  status: AttendanceStatus;
  clock_in: string | null;
  clock_out: string | null;
  hours_worked: number;
  notes: string;
  marked_by: number | null;
}

export interface StaffDocument {
  id: number;
  user_id: number;
  category: DocumentCategory;
  title: string;
  original_name: string;
  stored_name: string;
  mime_type: string;
  size_bytes: number;
  period_year: number | null;
  period_month: number | null;
  leave_request_id: number | null;
  loan_id: number | null;
  staff_visible: number;
  requires_acknowledgement: number;
  acknowledged_at: string | null;
  acknowledgement_note: string;
  notes: string;
  valid_until: string | null;
  uploaded_by: number | null;
  uploaded_at: string;
}

export interface Announcement {
  id: number;
  title: string;
  body: string;
  category: AnnouncementCategory;
  pinned: number;
  author_id: number | null;
  published_at: string;
  expires_at: string | null;
  created_at: string;
}

export interface LeaveBalance {
  leaveType: LeaveType;
  /** The employee's working week, which sets their entitlement. */
  workWeek: 5 | 6;
  /** Days a year this leave type grants them. */
  entitlement: number;
  /** The cycle this balance sits in, measured from the employee's start date. */
  cycle: { start: string; end: string; index: number; months: number } | null;
  /** Whether unused days are forfeited when that cycle ends. */
  cycleForfeits: boolean;
  /** Months a day may be carried before it expires (0 = carried indefinitely). */
  carryOverMonths: number;
  /** The next batch of days to fall away, and the day they go. */
  expiry: { days: number; on: string } | null;
  /** The employee's first day, which is what the cycle is measured from. */
  startDate: string | null;
  opening: number;
  accrued: number;
  taken: number;
  adjustments: number;
  /** Days locked up in requests still awaiting a decision. */
  committed: number;
  /** opening + accrued - taken + adjustments. Approved leave is already deducted. */
  balance: number;
  /** balance - committed: what the employee can still safely book. */
  available: number;
}

export interface OfficeLocation {
  id: number;
  name: string;
  address: string;
  latitude: number;
  longitude: number;
  radius_metres: number;
  active: number;
}

export type LoanStatus = "PENDING" | "APPROVED" | "DECLINED" | "ACTIVE" | "SETTLED" | "CANCELLED";

export interface Loan {
  id: number;
  reference: string;
  user_id: number;
  kind: "LOAN" | "SALARY_ADVANCE";
  amount_requested: number;
  amount_approved: number | null;
  reason: string;
  repayment_months: number;
  interest_rate: number;
  monthly_instalment: number | null;
  total_repayable: number | null;
  first_deduction_date: string | null;
  status: LoanStatus;
  decided_by: number | null;
  decided_at: string | null;
  decision_note: string;
  created_at: string;
}

export interface LoanRepayment {
  id: number;
  loan_id: number;
  instalment_no: number;
  due_date: string;
  amount_due: number;
  amount_paid: number;
  paid_at: string | null;
  status: "SCHEDULED" | "PAID" | "PARTIAL" | "MISSED" | "WAIVED";
  note: string;
  recorded_by: number | null;
}

export type EventType =
  | "WORKING_SATURDAY"
  | "COMPANY_EVENT"
  | "TRAINING"
  | "DEADLINE"
  | "SHUTDOWN"
  | "OTHER";

export interface CompanyEvent {
  id: number;
  title: string;
  description: string;
  event_date: string;
  end_date: string | null;
  start_time: string;
  end_time: string;
  event_type: EventType;
  counts_as_working_day: number;
  department: string;
  colour: string;
  created_by: number | null;
  created_at: string;
}

/** One item on the shared annual calendar, whatever its origin. */
export interface CalendarEntry {
  date: string;
  kind: "LEAVE" | "HOLIDAY" | "EVENT" | "BIRTHDAY" | "ANNIVERSARY";
  title: string;
  detail: string;
  colour: string;
  userId?: number;
  href?: string;
}
