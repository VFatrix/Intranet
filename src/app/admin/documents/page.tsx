import Link from "next/link";
import { requireManager } from "@/lib/auth";
import { db } from "@/lib/db";
import { CATEGORY_LABELS, activeWarnings, formatBytes } from "@/lib/documents";
import { formatDate, formatDateTime, MONTH_NAMES } from "@/lib/dates";
import { Alert, Avatar, Badge, Card, EmptyState, PageHeader, StatTile, TableScroll, Td, Th } from "@/components/ui";
import { IconDownload } from "@/components/icons";
import type { DocumentCategory, StaffDocument } from "@/lib/types";

export const dynamic = "force-dynamic";
export const metadata = { title: "HR documents · Avemel" };

const TABS: { value: DocumentCategory | "ALL"; label: string }[] = [
  { value: "ALL", label: "Everything" },
  { value: "CONTRACT", label: "Contracts" },
  { value: "EMPLOYMENT_LETTER", label: "Letters of employment" },
  { value: "PAYSLIP", label: "Payslips" },
  { value: "WARNING_LETTER", label: "Warning letters" },
  { value: "AOD", label: "Acknowledgements of debt" },
  { value: "SICK_NOTE", label: "Sick notes" },
  { value: "POLICY", label: "Policies" },
  { value: "DISCIPLINARY", label: "Disciplinary" },
];

type Row = StaffDocument & {
  first_name: string;
  last_name: string;
  employee_number: string;
  uploaded_by_name: string | null;
};

export default async function HrDocumentsPage({
  searchParams,
}: {
  searchParams: Promise<{ category?: string }>;
}) {
  const viewer = await requireManager();
  const { category = "ALL" } = await searchParams;

  const predicates: string[] = [];
  const params: unknown[] = [];
  if (category !== "ALL") {
    predicates.push("d.category = ?");
    params.push(category);
  }
  if (viewer.role !== "ADMIN") {
    predicates.push("d.user_id = ?", "d.staff_visible = 1");
    params.push(viewer.id);
  }
  const where = predicates.length ? `WHERE ${predicates.join(" AND ")}` : "";

  const docs = db()
    .prepare(
      `SELECT d.*, u.first_name, u.last_name, u.employee_number,
              a.first_name || ' ' || a.last_name AS uploaded_by_name
       FROM documents d
       JOIN users u ON u.id = d.user_id
       LEFT JOIN users a ON a.id = d.uploaded_by
       ${where}
       ORDER BY d.uploaded_at DESC
       LIMIT 300`,
    )
    .all(...params) as Row[];

  const warnings = activeWarnings(viewer);

  const awaitingAck = db()
    .prepare(
      `SELECT d.*, u.first_name, u.last_name, u.employee_number, '' AS uploaded_by_name
       FROM documents d JOIN users u ON u.id = d.user_id
       WHERE d.requires_acknowledgement = 1 AND d.acknowledged_at IS NULL
         ${viewer.role === "ADMIN" ? "" : "AND d.user_id = ? AND d.staff_visible = 1"}
       ORDER BY d.uploaded_at DESC`,
    )
    .all(...(viewer.role === "ADMIN" ? [] : [viewer.id])) as Row[];

  // Staff with no contract on file — the compliance gap worth chasing.
  const missingContracts = db()
    .prepare(
      `SELECT u.id, u.first_name, u.last_name, u.employee_number, u.start_date
       FROM users u
       WHERE u.status != 'TERMINATED'
         ${viewer.role === "ADMIN" ? "" : "AND u.id = ?"}
         AND NOT EXISTS (SELECT 1 FROM documents d WHERE d.user_id = u.id AND d.category = 'CONTRACT'
           ${viewer.role === "ADMIN" ? "" : "AND d.staff_visible = 1"})
       ORDER BY u.start_date`,
    )
    .all(...(viewer.role === "ADMIN" ? [] : [viewer.id])) as { id: number; first_name: string; last_name: string; employee_number: string; start_date: string }[];

  return (
    <div className="space-y-5">
      <PageHeader
        title={viewer.role === "ADMIN" ? "HR documents" : "My documents"}
        subtitle={viewer.role === "ADMIN" ? "Every document filed against an employee, across both divisions." : "Your staff-visible documents."}
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="Documents on file" value={docs.length} />
        <StatTile
          label="Awaiting acknowledgement"
          value={awaitingAck.length}
          tone={awaitingAck.length > 0 ? "warn" : "good"}
        />
        <StatTile label="Active warnings" value={warnings.length} tone={warnings.length > 0 ? "warn" : "good"} />
        <StatTile
          label="No contract on file"
          value={missingContracts.length}
          tone={missingContracts.length > 0 ? "bad" : "good"}
        />
      </div>

      {missingContracts.length > 0 ? (
        <Alert tone="warn">
          <p className="font-semibold">
            {missingContracts.length} employee{missingContracts.length === 1 ? " has" : "s have"} no signed contract on
            file.
          </p>
          <p className="mt-1">
            {missingContracts.slice(0, 8).map((p) => `${p.first_name} ${p.last_name}`).join(", ")}
            {missingContracts.length > 8 ? `, and ${missingContracts.length - 8} more` : ""}.
          </p>
        </Alert>
      ) : null}

      {awaitingAck.length > 0 ? (
        <Card title={`Waiting to be acknowledged (${awaitingAck.length})`} padded={false}>
          <ul className="divide-y divide-ink-100">
            {awaitingAck.map((d) => (
              <li key={d.id} className="flex items-center gap-3 px-4 py-3">
                <Avatar name={`${d.first_name} ${d.last_name}`} size={34} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-ink-900">
                    {d.first_name} {d.last_name}
                  </p>
                  <p className="truncate text-xs text-ink-500">
                    {CATEGORY_LABELS[d.category]} · {d.title} · filed {formatDate(d.uploaded_at.slice(0, 10))}
                  </p>
                </div>
                <Link href={`/admin/staff/${d.user_id}?tab=documents`} className="shrink-0 text-xs font-semibold text-brand-700 hover:underline">
                  Open record
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      <div className="flex flex-wrap gap-1.5">
        {TABS.map((t) => (
          <Link
            key={t.value}
            href={`/admin/documents?category=${t.value}`}
            className={`rounded-lg px-3 py-1.5 text-sm font-medium transition ${
              category === t.value ? "bg-brand-700 text-white" : "bg-white text-ink-600 ring-1 ring-ink-200 hover:bg-ink-50"
            }`}
          >
            {t.label}
          </Link>
        ))}
      </div>

      <Card padded={false}>
        {docs.length === 0 ? (
          <EmptyState
            title="Nothing filed in this category"
            hint="Documents are filed against an employee from their record."
          />
        ) : (
          <TableScroll>
            <table className="w-full min-w-[900px]">
              <thead className="border-b border-ink-200 bg-ink-50">
                <tr>
                  <Th>Employee</Th>
                  <Th>Document</Th>
                  <Th>Category</Th>
                  <Th>Period</Th>
                  <Th>Filed</Th>
                  <Th>Status</Th>
                  <Th>{""}</Th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ink-100">
                {docs.map((d) => (
                  <tr key={d.id} className="hover:bg-ink-50">
                    <Td>
                      <Link href={`/admin/staff/${d.user_id}?tab=documents`} className="font-medium text-ink-900 hover:underline">
                        {d.first_name} {d.last_name}
                      </Link>
                      <p className="text-xs text-ink-500">{d.employee_number}</p>
                    </Td>
                    <Td>
                      <p className="max-w-[220px] truncate">{d.title}</p>
                      <p className="text-xs text-ink-500">{formatBytes(d.size_bytes)}</p>
                    </Td>
                    <Td>{CATEGORY_LABELS[d.category]}</Td>
                    <Td className="whitespace-nowrap">
                      {d.period_year && d.period_month ? `${MONTH_NAMES[d.period_month - 1]} ${d.period_year}` : "—"}
                    </Td>
                    <Td className="whitespace-nowrap text-ink-500">{formatDateTime(d.uploaded_at)}</Td>
                    <Td>
                      {d.requires_acknowledgement === 1 ? (
                        d.acknowledged_at ? (
                          <Badge value="APPROVED" label="Acknowledged" />
                        ) : (
                          <Badge value="PENDING" label="Not signed" />
                        )
                      ) : d.staff_visible === 0 ? (
                        <Badge value="CANCELLED" label="Internal" />
                      ) : (
                        <span className="text-xs text-ink-400">—</span>
                      )}
                    </Td>
                    <Td className="text-right">
                      <a
                        href={`/api/documents/${d.id}`}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-xs font-semibold text-brand-700 hover:underline"
                      >
                        <IconDownload className="h-3.5 w-3.5" />
                        Open
                      </a>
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
