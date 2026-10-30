import Link from "next/link";
import { requireManager } from "@/lib/auth";
import { expiringLicences, takeOnQueue } from "@/lib/take-on";
import { formatDate, formatDateTime } from "@/lib/dates";
import { Alert, Avatar, Badge, Card, EmptyState, PageHeader, StatTile, TableScroll, Td, Th } from "@/components/ui";
import { IconAlert } from "@/components/icons";

export const dynamic = "force-dynamic";
export const metadata = { title: "Take-on forms · Avemel" };

const STATUS_LABEL: Record<string, string> = {
  NOT_STARTED: "Not started",
  DRAFT: "In progress",
  SUBMITTED: "Awaiting your check",
  RETURNED: "Sent back",
  VERIFIED: "Verified",
};

const STATUS_TONE: Record<string, string> = {
  NOT_STARTED: "ABSENT",
  DRAFT: "SCHEDULED",
  SUBMITTED: "PENDING",
  RETURNED: "DECLINED",
  VERIFIED: "APPROVED",
};

export default async function TakeOnQueuePage() {
  await requireManager();
  const queue = takeOnQueue();
  const licences = expiringLicences(60);

  const count = (status: string) => queue.filter((q) => q.status === status).length;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Take-on forms"
        subtitle="What each employee has given you: identity, contact, next of kin, tax, banking and licences."
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile
          label="Awaiting your check"
          value={count("SUBMITTED")}
          tone={count("SUBMITTED") > 0 ? "warn" : "good"}
        />
        <StatTile label="Not started" value={count("NOT_STARTED")} tone={count("NOT_STARTED") > 0 ? "bad" : "good"} />
        <StatTile label="In progress" value={count("DRAFT")} />
        <StatTile label="Verified" value={count("VERIFIED")} tone="good" />
      </div>

      {licences.length > 0 ? (
        <Card title={`Licences expiring within 60 days (${licences.length})`} padded={false}>
          <ul className="divide-y divide-ink-100">
            {licences.map((l) => (
              <li key={l.id} className="flex items-center gap-3 px-4 py-3">
                <IconAlert className="h-4 w-4 shrink-0 text-amber-600" />
                <div className="min-w-0 flex-1">
                  <Link href={`/admin/staff/${l.id}`} className="text-sm font-medium text-ink-900 hover:underline">
                    {l.first_name} {l.last_name}
                  </Link>
                  <p className="text-xs text-ink-500">
                    {l.drivers_licence_code ? `Code ${l.drivers_licence_code} · ` : ""}
                    {l.drivers_licence_expiry ? `licence expires ${formatDate(l.drivers_licence_expiry)}` : ""}
                    {l.pdp_expiry ? `${l.drivers_licence_expiry ? " · " : ""}PDP expires ${formatDate(l.pdp_expiry)}` : ""}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      {count("NOT_STARTED") > 0 ? (
        <Alert tone="warn">
          {count("NOT_STARTED")} employee{count("NOT_STARTED") === 1 ? " has" : "s have"} not started their take-on
          form. They are prompted every time they open the app; a nudge in person usually does the rest.
        </Alert>
      ) : null}

      <Card padded={false}>
        {queue.length === 0 ? (
          <EmptyState title="No staff on record" />
        ) : (
          <TableScroll>
            <table className="w-full min-w-[780px]">
              <thead className="border-b border-ink-200 bg-ink-50">
                <tr>
                  <Th>Employee</Th>
                  <Th>Division</Th>
                  <Th>Department</Th>
                  <Th>Started</Th>
                  <Th>Form</Th>
                  <Th>Submitted</Th>
                  <Th>{""}</Th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ink-100">
                {queue.map((q) => (
                  <tr key={q.user_id} className="hover:bg-ink-50">
                    <td className="px-3 py-2.5">
                      <div className="flex items-center gap-2.5">
                        <Avatar name={`${q.first_name} ${q.last_name}`} size={32} />
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium text-ink-900">
                            {q.first_name} {q.last_name}
                          </p>
                          <p className="text-xs text-ink-500">{q.employee_number}</p>
                        </div>
                      </div>
                    </td>
                    <Td>{q.division_name ?? "—"}</Td>
                    <Td>{q.department || "—"}</Td>
                    <Td className="whitespace-nowrap">{formatDate(q.start_date)}</Td>
                    <Td>
                      <Badge value={STATUS_TONE[q.status]} label={STATUS_LABEL[q.status]} />
                    </Td>
                    <Td className="whitespace-nowrap text-ink-500">
                      {q.submitted_at ? formatDateTime(q.submitted_at) : "—"}
                    </Td>
                    <Td className="text-right">
                      <Link
                        href={`/admin/staff/${q.user_id}?tab=take-on`}
                        className="text-xs font-semibold text-brand-700 hover:underline"
                      >
                        {q.status === "SUBMITTED" ? "Check it" : "Open"}
                      </Link>
                    </Td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableScroll>
        )}
      </Card>
    </div>
  );
}
