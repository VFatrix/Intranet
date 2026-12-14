"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { useFormStatus } from "react-dom";
import { createEmployee, saveEmployee, type StaffFormState } from "./actions";
import { Alert, ErrorList } from "@/components/ui";

export interface StaffFormValues {
  id?: number;
  employeeNumber: string;
  firstName: string;
  lastName: string;
  email: string;
  role: string;
  divisionId: number | null;
  payBasis: string;
  workDaysPerWeek: number;
  restDays: string;
  worksRoster: boolean;
  annualLeaveDays: number;
  ordinaryHoursPerDay: number;
  ordinaryHoursPerWeek: number;
  jobTitle: string;
  department: string;
  managerId: number | null;
  phone: string;
  dateOfBirth: string;
  idNumber: string;
  emergencyContactName: string;
  emergencyContactPhone: string;
  basicSalary: number;
  startDate: string;
  probationEndDate: string;
  employmentType: string;
  status: string;
  endDate: string;
}

function Submit({ label }: { label: string }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className="btn-primary w-full sm:w-auto" disabled={pending}>
      {pending ? "Saving…" : label}
    </button>
  );
}

export function StaffForm({
  mode,
  values,
  divisions,
  managers,
  departments,
}: {
  mode: "create" | "edit";
  values: StaffFormValues;
  divisions: { id: number; name: string }[];
  managers: { id: number; name: string }[];
  departments: string[];
}) {
  const [state, action] = useActionState(
    mode === "create" ? createEmployee : saveEmployee,
    { errors: [] } as StaffFormState,
  );

  if (mode === "create" && state.temporaryPassword && state.createdUserId) {
    return (
      <div className="space-y-4">
        <Alert tone="success">
          <p className="font-semibold">Employee account created.</p>
          <p className="mt-2">Temporary password. Give it to the employee in person.</p>
          <code className="mt-2 inline-block rounded bg-white/70 px-2 py-1 font-mono font-bold">
            {state.temporaryPassword}
          </code>
          <p className="mt-2">They must choose a new password at first sign-in.</p>
        </Alert>
        <Link href={`/admin/staff/${state.createdUserId}`} className="btn-secondary inline-flex">
          View employee record
        </Link>
      </div>
    );
  }

  // Working days and hours move together: the BCEA allows 9 ordinary hours a
  // day on a five-day week and 8 on a six-day, capped at 45 a week either way.
  // Changing the week suggests the matching hours, which can then be edited.
  const [workDays, setWorkDays] = useState(String(values.workDaysPerWeek || 5));

  // Which days they are off, not merely how many. Avemel works seven days, so
  // a five-day week says nothing about which five — one employee is off every
  // Saturday and works every Sunday.
  const [rest, setRest] = useState<string[]>(
    values.restDays ? values.restDays.split(",").map((d) => d.trim().toUpperCase()).filter(Boolean) : [],
  );
  // Only staff on hours and shifts have no set days; everybody else has fixed
  // ones. On a roster the day off moves, so there is nothing to tick.
  const [roster, setRoster] = useState(Boolean(values.worksRoster));

  // Annual leave agreed with this person above the standard figure — a
  // promotion, a negotiated package. Blank leaves them on the standard.
  const [annualDays, setAnnualDays] = useState(
    values.annualLeaveDays ? String(values.annualLeaveDays) : "",
  );
  const standardAnnual = Number(workDays) === 6 ? 18 : 15;
  const belowFloor = annualDays !== "" && Number(annualDays) > 0 && Number(annualDays) < standardAnnual;
  const restExpected = 7 - Number(workDays);
  const restMismatch = rest.length > 0 && rest.length !== restExpected;

  function toggleRest(code: string) {
    setRest((prev) => (prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code]));
  }
  const [hoursPerDay, setHoursPerDay] = useState(String(values.ordinaryHoursPerDay || 9));
  const [hoursPerWeek, setHoursPerWeek] = useState(String(values.ordinaryHoursPerWeek || 45));

  function chooseWorkDays(days: string) {
    setWorkDays(days);
    const suggested = days === "6" ? 8 : 9;
    setHoursPerDay(String(suggested));
    setHoursPerWeek(String(Math.min(45, suggested * Number(days))));
  }

  const weeklyFromDaily = Number(hoursPerDay) * Number(workDays);
  const overStatutoryWeek = Number(hoursPerWeek) > 45;
  const dailyDisagrees = Math.abs(weeklyFromDaily - Number(hoursPerWeek)) > 0.01;

  return (
    <form action={action} className="space-y-5">
      {values.id ? <input type="hidden" name="id" value={values.id} /> : null}

      <ErrorList errors={state.errors} />

      <section className="card p-4">
        <h2 className="mb-3 text-sm font-semibold text-ink-800">Identity</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <Text name="employeeNumber" label="Employee number" defaultValue={values.employeeNumber} required />
          <Select name="divisionId" label="Division" defaultValue={String(values.divisionId ?? "")}>
            <option value="">Not assigned</option>
            {divisions.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </Select>
          <Text name="firstName" label="First name" defaultValue={values.firstName} required />
          <Text name="lastName" label="Last name" defaultValue={values.lastName} required />
          <Text name="email" label="Email address" type="email" defaultValue={values.email} required
                hint="Leave a placeholder @avemel.local address for staff with no mailbox — they sign in with their employee number." />
          <Text name="phone" label="Phone" type="tel" defaultValue={values.phone} />
          <Text name="dateOfBirth" label="Date of birth" type="date" defaultValue={values.dateOfBirth}
                hint="Drives the birthday calendar." />
          <Text name="idNumber" label="Identity number" defaultValue={values.idNumber} />
        </div>
      </section>

      <section className="card p-4">
        <h2 className="mb-3 text-sm font-semibold text-ink-800">The job</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <Text name="jobTitle" label="Job title" defaultValue={values.jobTitle} />
          <div>
            <label htmlFor="department" className="label">
              Department
            </label>
            <input id="department" name="department" list="departments" defaultValue={values.department} className="field" />
            <datalist id="departments">
              {departments.map((d) => (
                <option key={d} value={d} />
              ))}
            </datalist>
          </div>
          <Select name="managerId" label="Reports to" defaultValue={String(values.managerId ?? "")}>
            <option value="">Nobody</option>
            {managers.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </Select>
          <Select name="role" label="Access level" defaultValue={values.role}>
            <option value="STAFF">Staff — their own records only</option>
            <option value="MANAGER">Manager — back office, approves leave and loans</option>
            <option value="ADMIN">Administrator — everything, including settings</option>
          </Select>
          <Select name="employmentType" label="Employment type" defaultValue={values.employmentType}>
            <option value="PERMANENT">Permanent</option>
            <option value="FIXED_TERM">Fixed term</option>
            <option value="PART_TIME">Part time</option>
            <option value="CONTRACTOR">Contractor</option>
            <option value="INTERN">Intern</option>
          </Select>
          <Select name="payBasis" label="Paid" defaultValue={values.payBasis}>
            <option value="MONTHLY">Monthly</option>
            <option value="WEEKLY">Weekly</option>
            <option value="HOURLY">Hourly</option>
          </Select>

          <Text name="basicSalary" label="Basic pay" type="number" step="0.01" defaultValue={String(values.basicSalary || "")}
                hint="Used to check loan affordability. Leave blank if not applicable." />
          <Text name="startDate" label="Start date" type="date" defaultValue={values.startDate} required />
          <Text name="probationEndDate" label="Probation ends" type="date" defaultValue={values.probationEndDate}
                hint="Flagged on the dashboard 45 days before it arrives." />
          <Select name="status" label="Status" defaultValue={values.status}>
            <option value="ACTIVE">Active</option>
            <option value="ON_NOTICE">On notice</option>
            <option value="TERMINATED">Left the company</option>
          </Select>
          <Text name="endDate" label="Last day" type="date" defaultValue={values.endDate}
                hint="For fixed-term contracts and leavers." />
        </div>
      </section>

      <section className="card p-4">
        <h2 className="mb-1 text-sm font-semibold text-ink-800">Hours of work</h2>
        <p className="mb-3 text-xs text-ink-500">
          The working week sets their leave entitlement. <strong>Which</strong> days they are off decides how a leave
          request is costed — we work seven days, so five days a week does not mean Monday to Friday. Ordinary hours are
          what the attendance register measures a day against; anything beyond them reads as overtime.
        </p>

        <div className="grid gap-4 sm:grid-cols-3">
          <div>
            <label htmlFor="workDaysPerWeek" className="label">
              Working days
            </label>
            <select
              id="workDaysPerWeek"
              name="workDaysPerWeek"
              value={workDays}
              onChange={(e) => chooseWorkDays(e.target.value)}
              className="field"
            >
              <option value="5">Five days a week</option>
              <option value="6">Six days a week</option>
            </select>
          </div>

          <div>
            <label htmlFor="annualLeaveDays" className="label">
              Annual leave days a year
            </label>
            <input
              id="annualLeaveDays"
              name="annualLeaveDays"
              type="number"
              step="0.5"
              min="0"
              value={annualDays}
              onChange={(e) => setAnnualDays(e.target.value)}
              placeholder={`${standardAnnual} (standard)`}
              className="field"
            />
            {belowFloor ? (
              <p className="mt-1.5 text-xs font-medium text-amber-700">
                The BCEA requires {standardAnnual} days on a {workDays}-day week. Leave this blank for the standard.
              </p>
            ) : (
              <p className="mt-1.5 text-xs text-ink-500">
                {annualDays && Number(annualDays) > 0
                  ? `Agreed personally. The standard for a ${workDays}-day week is ${standardAnnual}; they will carry up to ${Number(annualDays) * 2}.`
                  : `Blank uses the standard ${standardAnnual} days. Set it only where a contract is better than that.`}
              </p>
            )}
          </div>

          <div className="sm:col-span-3">
            <label className="flex cursor-pointer items-start gap-2.5 rounded-lg bg-ink-100 px-3.5 py-3">
              <input
                type="checkbox"
                id="worksRoster"
                name="worksRoster"
                checked={roster}
                onChange={(e) => setRoster(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-brand-600"
              />
              <span className="text-sm">
                <span className="font-semibold text-ink-900">Works a rotating roster</span>
                <span className="mt-0.5 block text-xs text-ink-600">
                  For staff on hours and shifts, whose day off moves week to week. Their leave is charged as{" "}
                  {workDays} sevenths of the days it covers, since there is no set day to leave out.
                </span>
              </span>
            </label>
          </div>

          <div className="sm:col-span-3" hidden={roster}>
            <span className="label">Days off</span>
            <div className="mt-1 flex flex-wrap gap-1.5">
              {[
                ["MON", "Mon"], ["TUE", "Tue"], ["WED", "Wed"], ["THU", "Thu"],
                ["FRI", "Fri"], ["SAT", "Sat"], ["SUN", "Sun"],
              ].map(([code, short]) => {
                const on = rest.includes(code);
                return (
                  <label
                    key={code}
                    className={`cursor-pointer rounded-lg border px-3 py-1.5 text-sm font-medium ${
                      on
                        ? "border-brand-600 bg-brand-50 text-brand-800"
                        : "border-ink-200 bg-white text-ink-600 hover:border-ink-300"
                    }`}
                  >
                    <input
                      type="checkbox"
                      name="restDays"
                      value={code}
                      checked={on}
                      onChange={() => toggleRest(code)}
                      className="sr-only"
                    />
                    {short}
                  </label>
                );
              })}
            </div>
            {rest.length === 0 ? (
              <p className="mt-1.5 text-xs text-ink-500">
                Not recorded. Leave is costed as though they are off{" "}
                {Number(workDays) === 6 ? "on Sundays" : "at the weekend"} — set the real days to be sure.
              </p>
            ) : restMismatch ? (
              <p className="mt-1.5 text-xs font-medium text-amber-700">
                {workDays} days a week means {restExpected} day{restExpected === 1 ? "" : "s"} off, but{" "}
                {rest.length} {rest.length === 1 ? "is" : "are"} ticked.
              </p>
            ) : (
              <p className="mt-1.5 text-xs text-ink-500">
                Their leave requests will not be charged for these days.
              </p>
            )}
          </div>

          <div>
            <label htmlFor="ordinaryHoursPerDay" className="label">
              Ordinary hours a day
            </label>
            <input
              id="ordinaryHoursPerDay"
              name="ordinaryHoursPerDay"
              type="number"
              step="0.25"
              min="0"
              max="24"
              required
              value={hoursPerDay}
              onChange={(e) => setHoursPerDay(e.target.value)}
              className="field"
            />
          </div>

          <div>
            <label htmlFor="ordinaryHoursPerWeek" className="label">
              Ordinary hours a week
            </label>
            <input
              id="ordinaryHoursPerWeek"
              name="ordinaryHoursPerWeek"
              type="number"
              step="0.25"
              min="0"
              max="168"
              required
              value={hoursPerWeek}
              onChange={(e) => setHoursPerWeek(e.target.value)}
              className="field"
            />
          </div>
        </div>

        <div className="mt-3 space-y-2">
          {overStatutoryWeek ? (
            <Alert tone="error">
              Ordinary hours cannot exceed 45 a week. Anything beyond that is overtime and is paid at a premium.
            </Alert>
          ) : null}
          {!overStatutoryWeek && dailyDisagrees && Number(hoursPerDay) > 0 ? (
            <Alert tone="warn">
              {hoursPerDay} hours across {workDays} days comes to {weeklyFromDaily} a week, not {hoursPerWeek}. That is
              fine if the week is deliberately uneven — a short Saturday, say — but worth a second look.
            </Alert>
          ) : null}
        </div>
      </section>

      <section className="card p-4">
        <h2 className="mb-3 text-sm font-semibold text-ink-800">Next of kin</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <Text name="emergencyContactName" label="Emergency contact" defaultValue={values.emergencyContactName} />
          <Text name="emergencyContactPhone" label="Emergency contact number" type="tel" defaultValue={values.emergencyContactPhone} />
        </div>
      </section>

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Link href={values.id ? `/admin/staff/${values.id}` : "/admin/staff"} className="btn-secondary justify-center">
          Cancel
        </Link>
        <Submit label={mode === "create" ? "Create the employee" : "Save changes"} />
      </div>
    </form>
  );
}

function Text({
  name,
  label,
  defaultValue,
  type = "text",
  required,
  step,
  hint,
}: {
  name: string;
  label: string;
  defaultValue?: string;
  type?: string;
  required?: boolean;
  step?: string;
  hint?: string;
}) {
  return (
    <div>
      <label htmlFor={name} className="label">
        {label}
      </label>
      <input id={name} name={name} type={type} step={step} required={required} defaultValue={defaultValue} className="field" />
      {hint ? <p className="mt-1 text-xs text-ink-500">{hint}</p> : null}
    </div>
  );
}

function Select({
  name,
  label,
  defaultValue,
  children,
}: {
  name: string;
  label: string;
  defaultValue?: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <label htmlFor={name} className="label">
        {label}
      </label>
      <select id={name} name={name} defaultValue={defaultValue} className="field">
        {children}
      </select>
    </div>
  );
}
