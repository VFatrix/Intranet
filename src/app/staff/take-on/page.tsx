import { requireUser } from "@/lib/auth";
import { completeness, detailsFor, labelFor } from "@/lib/take-on";
import { formatDateTime } from "@/lib/dates";
import { Alert, Card, PageHeader } from "@/components/ui";
import { TakeOnForm } from "./take-on-form";

export const dynamic = "force-dynamic";
export const metadata = { title: "Take-on form · Avemel" };

export default async function TakeOnPage() {
  const user = await requireUser();
  const details = detailsFor(user.id);
  const progress = completeness(details);
  const status = details?.status ?? "NOT_STARTED";

  if (status === "SUBMITTED" || status === "VERIFIED") {
    return (
      <div className="mx-auto max-w-2xl space-y-5">
        <PageHeader title="Take-on form" subtitle="The details Avemel holds for you." />

        <Alert tone={status === "VERIFIED" ? "success" : "info"}>
          {status === "VERIFIED" ? (
            <>
              Your form was checked and accepted by HR on {formatDateTime(details?.verified_at)}. If something needs
              changing — a new address, a new bank account — speak to HR and they will reopen it.
            </>
          ) : (
            <>
              Your form was submitted on {formatDateTime(details?.submitted_at)} and is with HR. You will see it here
              once they have checked it, and they will let you know if anything needs correcting.
            </>
          )}
        </Alert>

        <Card title="What you sent">
          <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
            {[
              ["Full names", details?.full_names],
              ["Identity number", details?.id_number],
              ["Cellphone", details?.cell_number],
              ["Home address", details?.physical_address],
              ["Next of kin", details?.kin_name ? `${details.kin_name} (${details.kin_relationship})` : ""],
              ["Their number", details?.kin_phone],
              ["Tax reference", details?.tax_number],
              ["Bank", details?.bank_name],
              // Only the last four digits, so a shoulder-surfer learns nothing.
              [
                "Account",
                details?.bank_account_number
                  ? `•••• ${details.bank_account_number.slice(-4)}`
                  : "",
              ],
              ["Driving licence", details?.drivers_licence_code],
            ].map(([label, value]) => (
              <div key={String(label)}>
                <dt className="text-xs font-medium uppercase tracking-wide text-ink-500">{label}</dt>
                <dd className="mt-0.5 text-sm text-ink-800">{value || "—"}</dd>
              </div>
            ))}
          </dl>
        </Card>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <PageHeader
        title="Take-on form"
        subtitle="Avemel needs these details to put you on payroll, pay your salary into the right account, and reach someone if anything happens to you at work."
      />

      {status === "RETURNED" ? (
        <Alert tone="warn">
          <p className="font-semibold">HR has sent your form back for correction.</p>
          {details?.review_note ? <p className="mt-1">“{details.review_note}”</p> : null}
          <p className="mt-1">Put it right below and submit it again.</p>
        </Alert>
      ) : null}

      {status === "DRAFT" && progress.answered > 0 ? (
        <Card>
          <div className="flex flex-wrap items-center gap-3">
            <div className="h-2 w-40 overflow-hidden rounded-full bg-ink-200">
              <div className="h-full rounded-full bg-brand-600" style={{ width: `${progress.percent}%` }} />
            </div>
            <span className="text-sm text-ink-600">
              {progress.answered} of {progress.total} required answers
            </span>
          </div>
          {progress.missing.length > 0 ? (
            <p className="mt-2 text-xs text-ink-500">
              Still needed: {progress.missing.map(labelFor).join(", ")}.
            </p>
          ) : null}
        </Card>
      ) : null}

      <TakeOnForm
        name={`${user.first_name} ${user.last_name}`}
        details={
          details
            ? (Object.fromEntries(
                Object.entries(details).map(([k, v]) => [k, v === null ? "" : String(v)]),
              ) as Record<string, string>)
            : {}
        }
      />
    </div>
  );
}
