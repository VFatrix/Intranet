import Link from "next/link";
import { requireManager } from "@/lib/auth";
import { registrations } from "@/lib/registrations";
import { selfRegistrationEnabled } from "@/lib/settings";
import { formatDateTime } from "@/lib/dates";
import { Alert, Avatar, Badge, Card, EmptyState, PageHeader, StatTile } from "@/components/ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Registrations · Avemel" };

export default async function RegistrationsPage() {
  await requireManager();
  const all = registrations();
  const pending = all.filter((r) => r.status === "PENDING");
  const approved = all.filter((r) => r.status === "APPROVED");
  const declined = all.filter((r) => r.status === "DECLINED");
  const open = selfRegistrationEnabled();

  return (
    <div className="space-y-5">
      <PageHeader
        title="Registrations"
        subtitle="New starters who filled in their own take-on form. Nobody has an account until you approve them."
      />

      <div className="grid grid-cols-3 gap-3">
        <StatTile label="Waiting for you" value={pending.length} tone={pending.length > 0 ? "warn" : "good"} />
        <StatTile label="Approved" value={approved.length} tone="good" />
        <StatTile label="Declined" value={declined.length} />
      </div>

      {!open ? (
        <Alert tone="info">
          The Register button is switched off, so no new registrations can arrive. Turn it back on under Settings.
        </Alert>
      ) : null}

      <Card title={`Waiting for you (${pending.length})`} padded={false}>
        {pending.length === 0 ? (
          <EmptyState
            title="Nothing waiting"
            hint="Registrations sent from the sign-in page land here for you to check."
          />
        ) : (
          <ul className="divide-y divide-ink-100">
            {pending.map((r) => (
              <li key={r.id}>
                <Link href={`/admin/registrations/${r.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-ink-50">
                  <Avatar name={`${r.first_name} ${r.last_name}`} size={38} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-ink-900">
                      {r.first_name} {r.last_name}
                    </p>
                    <p className="truncate text-xs text-ink-500">
                      {r.claimed_job_title || "No job title given"}
                      {r.division_name ? ` · ${r.division_name}` : ""} · sent {formatDateTime(r.created_at)}
                    </p>
                  </div>
                  <Badge value="PENDING" label="Check and approve" />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {approved.length + declined.length > 0 ? (
        <Card title="Already dealt with" padded={false}>
          <ul className="divide-y divide-ink-100">
            {[...approved, ...declined].slice(0, 30).map((r) => (
              <li key={r.id} className="flex items-center gap-3 px-4 py-3">
                <Avatar name={`${r.first_name} ${r.last_name}`} size={32} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-ink-900">
                    {r.status === "APPROVED" && r.user_id ? (
                      <Link href={`/admin/staff/${r.user_id}`} className="hover:underline">
                        {r.first_name} {r.last_name}
                      </Link>
                    ) : (
                      `${r.first_name} ${r.last_name}`
                    )}
                  </p>
                  <p className="truncate text-xs text-ink-500">
                    {r.status === "APPROVED" ? "Approved" : "Declined"}
                    {r.reviewer_name ? ` by ${r.reviewer_name}` : ""} · {formatDateTime(r.reviewed_at)}
                    {r.review_note ? ` · ${r.review_note}` : ""}
                  </p>
                </div>
                <Badge value={r.status} />
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
    </div>
  );
}
