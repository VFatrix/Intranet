import Link from "next/link";
import { notFound } from "next/navigation";
import { requireManager } from "@/lib/auth";
import { answersFor, possibleMatches, registrationById, suggestedTerms } from "@/lib/registrations";
import { divisions, departments, staff } from "@/lib/users";
import { formatDate, formatDateTime } from "@/lib/dates";
import { Alert, Avatar, Badge, Card, PageHeader } from "@/components/ui";
import { ApprovalForm, DeclineForm } from "./approval-form";

export const dynamic = "force-dynamic";
export const metadata = { title: "Registration · Avemel" };

export default async function RegistrationPage({ params }: { params: Promise<{ id: string }> }) {
  const viewer = await requireManager();
  const { id } = await params;
  const reg = registrationById(Number(id));
  if (!reg) notFound();

  const matches = possibleMatches(reg);
  const answers = answersFor(reg);
  const terms = suggestedTerms(reg);
  const divs = divisions().map((d) => ({ id: d.id, name: d.name }));
  const managers = staff()
    .filter((s) => s.role === "MANAGER" || s.role === "ADMIN")
    .map((s) => ({ id: s.id, name: `${s.first_name} ${s.last_name}` }));

  return (
    <div className="space-y-5">
      <PageHeader
        title={`${reg.first_name} ${reg.last_name}`}
        subtitle={`Registered ${formatDateTime(reg.created_at)}${reg.division_name ? ` · ${reg.division_name}` : ""}`}
      />

      <p className="text-sm">
        <Link href="/admin/registrations" className="text-ink-600 hover:underline">
          ← All registrations
        </Link>
      </p>

      {reg.status !== "PENDING" ? (
        <Alert tone={reg.status === "APPROVED" ? "success" : "info"}>
          {reg.status === "APPROVED" ? (
            <>
              Approved by {reg.reviewer_name ?? "an administrator"} on {formatDateTime(reg.reviewed_at)}.{" "}
              {reg.user_id ? (
                <Link href={`/admin/staff/${reg.user_id}`} className="font-semibold underline">
                  Open their staff record
                </Link>
              ) : null}
            </>
          ) : (
            <>
              Declined by {reg.reviewer_name ?? "an administrator"} on {formatDateTime(reg.reviewed_at)}.
              {reg.review_note ? ` ${reg.review_note}` : ""} Nothing was created.
            </>
          )}
        </Alert>
      ) : null}

      {matches.length > 0 ? (
        <Alert tone="warn">
          <strong>This may already be somebody on the roster.</strong> Approving would create a second record for
          them, with a second leave balance. Check before you do.
          <ul className="mt-2 space-y-1">
            {matches.map((m) => (
              <li key={m.id}>
                <Link href={`/admin/staff/${m.id}`} className="font-semibold underline">
                  {m.first_name} {m.last_name} ({m.employee_number})
                </Link>{" "}
                — {m.reason}
              </li>
            ))}
          </ul>
        </Alert>
      ) : null}

      <Card title="What they told you">
        <div className="mb-4 flex items-center gap-3">
          <Avatar name={`${reg.first_name} ${reg.last_name}`} size={44} />
          <div>
            <p className="text-sm font-semibold text-ink-900">
              {reg.first_name} {reg.last_name}
            </p>
            <p className="text-xs text-ink-500">
              {reg.email}
              {reg.claimed_job_title ? ` · ${reg.claimed_job_title}` : ""}
              {reg.claimed_department ? ` · ${reg.claimed_department}` : ""}
            </p>
          </div>
          <div className="ml-auto">
            <Badge value={reg.status} />
          </div>
        </div>

        {reg.claimed_start_date ? (
          <p className="mb-4 text-sm text-ink-600">
            They say they started on <strong>{formatDate(reg.claimed_start_date)}</strong>. Confirm it before you
            approve — the start date decides leave accrual and probation.
          </p>
        ) : null}

        {reg.message ? (
          <div className="mb-4 rounded-lg bg-ink-50 p-3">
            <p className="text-xs font-medium uppercase tracking-wide text-ink-500">Their note</p>
            <p className="mt-1 whitespace-pre-line text-sm text-ink-800">{reg.message}</p>
          </div>
        ) : null}

        <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
          {answers.map((a) => (
            <div key={a.label}>
              <dt className="text-xs font-medium uppercase tracking-wide text-ink-500">{a.label}</dt>
              <dd className="mt-0.5 break-words text-sm text-ink-800">{a.value}</dd>
            </div>
          ))}
        </dl>
      </Card>

      {reg.status === "PENDING" ? (
        viewer.role === "ADMIN" ? (
          <>
            <Card title="Their terms of employment">
              <p className="mb-4 text-sm text-ink-600">
                None of this comes from what they typed. You set it, and it is what goes on their record.
              </p>
              <ApprovalForm
                registrationId={reg.id}
                values={{ ...terms, probationEndDate: terms.probationEndDate ?? "" }}
                divisions={divs}
                managers={managers}
                departments={departments()}
              />
            </Card>

            <Card title="Not one of ours?">
              <DeclineForm registrationId={reg.id} />
            </Card>
          </>
        ) : (
          <Alert tone="info">
            Only an administrator can approve a registration, because it creates an employee record. Ask one of them
            to look at this.
          </Alert>
        )
      ) : null}
    </div>
  );
}
