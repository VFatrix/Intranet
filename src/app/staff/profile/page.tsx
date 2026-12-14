import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { userById } from "@/lib/users";
import { formatDate, serviceLabel } from "@/lib/dates";
import { describeRestDays, restDaysOrDefault } from "@/lib/rest-days";
import { Avatar, Badge, Card, PageHeader } from "@/components/ui";
import { ChangePasswordForm } from "./change-password";

export const dynamic = "force-dynamic";
export const metadata = { title: "My profile · Avemel" };

export default async function ProfilePage() {
  const user = await requireUser();
  if (user.must_change_password) {
    return (
      <div className="mx-auto max-w-2xl space-y-5">
        <PageHeader title="Choose a new password" />
        <p className="text-sm text-ink-600">For your security, choose a personal password before continuing.</p>
        <Card title="Change my password"><ChangePasswordForm /></Card>
        <form action="/api/sign-out" method="post">
          <button type="submit" className="btn-secondary">Sign out</button>
        </form>
      </div>
    );
  }

  const me = userById(user.id);
  if (!me) return null;

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <PageHeader title="My profile" />

      <Card>
        <div className="flex items-center gap-4">
          <Avatar name={`${me.first_name} ${me.last_name}`} size={60} />
          <div className="min-w-0">
            <h2 className="truncate text-lg font-bold text-ink-900">
              {me.first_name} {me.last_name}
            </h2>
            <p className="text-sm text-ink-600">{me.job_title}</p>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              <Badge value={me.role} />
              <span className="chip bg-ink-100 text-ink-700">{me.department}</span>
            </div>
          </div>
        </div>

        <dl className="mt-5 grid gap-x-6 gap-y-4 border-t border-ink-100 pt-5 sm:grid-cols-2">
          <Field label="Employee number">{me.employee_number}</Field>
          <Field label="Email">{me.email}</Field>
          <Field label="Phone">{me.phone || "—"}</Field>
          <Field label="Reports to">{me.manager_name ?? "—"}</Field>
          <Field label="Started">{formatDate(me.start_date)}</Field>
          <Field label="Years of service">{serviceLabel(me.start_date)}</Field>
          <Field label="Employment type">{me.employment_type.replace("_", " ").toLowerCase()}</Field>
          <Field label="Working week">
            {me.work_days_per_week} days a week
          </Field>
          {me.annual_leave_days > 0 ? (
            <Field label="Annual leave">{me.annual_leave_days} days a year, agreed with you</Field>
          ) : null}
          <Field label="My days off">
            {me.works_roster === 1
              ? "A rotating roster — no set days"
              : me.rest_days
                ? describeRestDays(restDaysOrDefault(me.rest_days, me.work_days_per_week))
                : `${describeRestDays(restDaysOrDefault("", me.work_days_per_week))} — not confirmed by HR`}
          </Field>
          <Field label="Ordinary hours">
            {me.ordinary_hours_per_day} a day · {me.ordinary_hours_per_week} a week
          </Field>
          <Field label="Date of birth">{formatDate(me.date_of_birth)}</Field>
          {me.probation_end_date ? <Field label="Probation ends">{formatDate(me.probation_end_date)}</Field> : null}
          <Field label="Emergency contact">
            {me.emergency_contact_name ? `${me.emergency_contact_name} · ${me.emergency_contact_phone}` : "—"}
          </Field>
        </dl>

        <p className="mt-5 rounded-lg bg-ink-100 px-3.5 py-3 text-xs text-ink-600">
          Something here wrong? HR keeps these records — ask them to correct it rather than changing it yourself, so
          there is a trail.
        </p>
      </Card>

      <Card title="Change my password">
        <ChangePasswordForm />
      </Card>

      <div className="flex flex-col gap-2 sm:flex-row">
        <Link href="/staff/take-on" className="btn-secondary flex-1 justify-center">
          My take-on form
        </Link>
        <Link href="/staff/documents" className="btn-secondary flex-1 justify-center">
          My documents
        </Link>
        <Link href="/staff/loans" className="btn-secondary flex-1 justify-center">
          Loans and advances
        </Link>
        <form action="/api/sign-out" method="post" className="flex-1">
          <button type="submit" className="btn-secondary w-full">
            Sign out
          </button>
        </form>
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs font-medium uppercase tracking-wide text-ink-500">{label}</dt>
      <dd className="mt-0.5 text-sm text-ink-800">{children}</dd>
    </div>
  );
}
