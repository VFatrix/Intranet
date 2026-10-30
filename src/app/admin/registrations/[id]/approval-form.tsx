"use client";

import { useActionState, useState } from "react";
import { useFormStatus } from "react-dom";
import { approve, decline, type ReviewState } from "../actions";
import { Alert, ErrorList } from "@/components/ui";

export interface TermsValues {
  employeeNumber: string;
  email: string;
  role: string;
  divisionId: number | null;
  payBasis: string;
  workDaysPerWeek: number;
  ordinaryHoursPerDay: number;
  ordinaryHoursPerWeek: number;
  jobTitle: string;
  department: string;
  managerId: number | null;
  basicSalary: number;
  startDate: string;
  probationEndDate: string;
  employmentType: string;
}

function Submit({ label, tone = "primary" }: { label: string; tone?: "primary" | "secondary" }) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      className={tone === "primary" ? "btn-primary w-full sm:w-auto" : "btn-secondary w-full sm:w-auto"}
      disabled={pending}
    >
      {pending ? "Working…" : label}
    </button>
  );
}

/**
 * The terms of employment, set by the administrator at the moment of
 * approval. The applicant's own answers are shown alongside for reference
 * but none of them fill these in: an employee number, a division, a working
 * week and a salary are the company's to decide.
 */
export function ApprovalForm({
  registrationId,
  values,
  divisions,
  managers,
  departments,
}: {
  registrationId: number;
  values: TermsValues;
  divisions: { id: number; name: string }[];
  managers: { id: number; name: string }[];
  departments: string[];
}) {
  const [state, action] = useActionState(approve, {} as ReviewState);
  const [workDays, setWorkDays] = useState(String(values.workDaysPerWeek));
  const [hoursPerDay, setHoursPerDay] = useState(String(values.ordinaryHoursPerDay));
  const [hoursPerWeek, setHoursPerWeek] = useState(String(values.ordinaryHoursPerWeek));

  // The statutory defaults follow the working week unless HR overrides them.
  function chooseWorkDays(next: string) {
    setWorkDays(next);
    setHoursPerDay(next === "6" ? "8" : "9");
    setHoursPerWeek("45");
  }

  const overStatutoryWeek = Number(hoursPerWeek) > 45;

  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="registrationId" value={registrationId} />
      <ErrorList errors={state.errors ?? []} />

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Employee number" name="employeeNumber" defaultValue={values.employeeNumber} required
               hint="Their number on the payroll. Change it if your numbering differs." />
        <Field label="Sign-in email" name="email" type="email" defaultValue={values.email} required
               hint="What they registered with. Change it to their work address if they have one." />

        <div>
          <label htmlFor="divisionId" className="label">Company</label>
          <select id="divisionId" name="divisionId" defaultValue={values.divisionId ?? ""} className="field">
            <option value="">None</option>
            {divisions.map((d) => (
              <option key={d.id} value={d.id}>{d.name}</option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="role" className="label">Access</label>
          <select id="role" name="role" defaultValue={values.role} className="field">
            <option value="STAFF">Staff — their own portal only</option>
            <option value="MANAGER">Manager — approves leave and loans</option>
            <option value="ADMIN">Administrator — full back office</option>
          </select>
        </div>

        <Field label="Job title" name="jobTitle" defaultValue={values.jobTitle} />

        <div>
          <label htmlFor="department" className="label">Department</label>
          <input id="department" name="department" list="departments" defaultValue={values.department} className="field" />
          <datalist id="departments">
            {departments.map((d) => <option key={d} value={d} />)}
          </datalist>
        </div>

        <div>
          <label htmlFor="managerId" className="label">Reports to</label>
          <select id="managerId" name="managerId" defaultValue={values.managerId ?? ""} className="field">
            <option value="">Nobody yet</option>
            {managers.map((m) => (
              <option key={m.id} value={m.id}>{m.name}</option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="employmentType" className="label">Employment type</label>
          <select id="employmentType" name="employmentType" defaultValue={values.employmentType} className="field">
            <option value="PERMANENT">Permanent</option>
            <option value="FIXED_TERM">Fixed term</option>
            <option value="PART_TIME">Part time</option>
            <option value="CONTRACTOR">Contractor</option>
            <option value="INTERN">Intern</option>
          </select>
        </div>

        <Field label="Start date" name="startDate" type="date" defaultValue={values.startDate} required
               hint="What they told you is filled in. Set the date payroll will use." />
        <Field label="Probation ends" name="probationEndDate" type="date" defaultValue={values.probationEndDate} />
      </div>

      <div className="rounded-lg border border-ink-200 p-4">
        <p className="mb-3 text-sm font-semibold text-ink-800">Working week and pay</p>
        <div className="grid gap-4 sm:grid-cols-3">
          <div>
            <label htmlFor="workDaysPerWeek" className="label">Working days</label>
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
            <label htmlFor="ordinaryHoursPerDay" className="label">Ordinary hours a day</label>
            <input id="ordinaryHoursPerDay" name="ordinaryHoursPerDay" type="number" step="0.25" min="0" max="24"
                   required value={hoursPerDay} onChange={(e) => setHoursPerDay(e.target.value)} className="field" />
          </div>

          <div>
            <label htmlFor="ordinaryHoursPerWeek" className="label">Ordinary hours a week</label>
            <input id="ordinaryHoursPerWeek" name="ordinaryHoursPerWeek" type="number" step="0.25" min="0" max="168"
                   required value={hoursPerWeek} onChange={(e) => setHoursPerWeek(e.target.value)} className="field" />
          </div>
        </div>

        {overStatutoryWeek ? (
          <div className="mt-3">
            <Alert tone="error">
              Ordinary hours cannot exceed 45 a week. Anything beyond that is overtime.
            </Alert>
          </div>
        ) : (
          <p className="mt-3 text-xs text-ink-500">
            {workDays === "6"
              ? "Six-day week: Saturdays count as working days, and they accrue 17 days of annual leave a year."
              : "Five-day week: Saturdays are not working days, and they accrue 15 days of annual leave a year."}
          </p>
        )}

        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="payBasis" className="label">Paid</label>
            <select id="payBasis" name="payBasis" defaultValue={values.payBasis} className="field">
              <option value="MONTHLY">Monthly</option>
              <option value="WEEKLY">Weekly</option>
              <option value="HOURLY">Hourly</option>
            </select>
          </div>
          <Field label="Basic salary a month" name="basicSalary" type="number" defaultValue={String(values.basicSalary)}
                 hint="Used to check what they can afford to repay on a loan. Leave at 0 if you would rather not hold it." />
        </div>
      </div>

      <Alert tone="warn">
        Approving creates their account straight away. They sign in with the email above and the password they chose
        when they registered — you never see it and never have to send them one. Their answers become their verified
        take-on form.
      </Alert>

      <Submit label="Approve and create the account" />
    </form>
  );
}

export function DeclineForm({ registrationId }: { registrationId: number }) {
  const [state, action] = useActionState(decline, {} as ReviewState);

  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="registrationId" value={registrationId} />
      <ErrorList errors={state.errors ?? []} />
      {state.ok ? <Alert tone="success">{state.ok}</Alert> : null}

      <div>
        <label htmlFor="note" className="label">Why are you turning this down?</label>
        <textarea id="note" name="note" rows={3} className="field"
                  placeholder="Not one of our employees, a duplicate of an existing record, details do not check out…" />
        <p className="mt-1 text-xs text-ink-500">
          Kept on the record of the decision. Nothing is sent to them automatically.
        </p>
      </div>

      <Submit label="Decline" tone="secondary" />
    </form>
  );
}

function Field({
  label, name, defaultValue, type = "text", required, hint,
}: {
  label: string; name: string; defaultValue?: string; type?: string; required?: boolean; hint?: string;
}) {
  return (
    <div>
      <label htmlFor={name} className="label">
        {label}
        {required ? <span className="ml-1 text-red-600">*</span> : null}
      </label>
      <input id={name} name={name} type={type} defaultValue={defaultValue} className="field" />
      {hint ? <p className="mt-1 text-xs text-ink-500">{hint}</p> : null}
    </div>
  );
}
