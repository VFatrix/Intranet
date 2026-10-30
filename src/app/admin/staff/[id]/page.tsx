import Link from "next/link";
import { notFound } from "next/navigation";
import { requireManager } from "@/lib/auth";
import { departments, divisions, staff, userById } from "@/lib/users";
import { balancesFor, leaveRequests, ledgerFor } from "@/lib/leave";
import { attendanceStats } from "@/lib/attendance";
import { loans } from "@/lib/loans";
import { activeWarnings, CATEGORY_LABELS, documentsFor } from "@/lib/documents";
import { completeness, detailsFor, takeOnStatus } from "@/lib/take-on";
import { formatDate, formatDateTime, serviceLabel } from "@/lib/dates";
import { Alert, Avatar, Badge, Card, EmptyState, Money, PageHeader, StatTile, TableScroll, Td, Th } from "@/components/ui";
import { IconDownload } from "@/components/icons";
import { StaffForm } from "../staff-form";
import { BalanceAdjuster, PasswordReset } from "./panels";
import { TakeOnReview } from "./take-on-review";

export const dynamic = "force-dynamic";

export default async function StaffRecordPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ created?: string; tab?: string }>;
}) {
  const viewer = await requireManager();
  const { id } = await params;
  const { created, tab = "overview" } = await searchParams;

  const person = userById(Number(id));
  if (!person) notFound();

  const balances = balancesFor(person.id);
  const requests = leaveRequests({ userId: person.id });
  const stats = attendanceStats(person.id, 90);
  const personLoans = loans({ userId: person.id });
  const docs = documentsFor(person.id);
  const warnings = activeWarnings(person.id);
  const ledger = ledgerFor(person.id).slice(0, 25);
  const details = detailsFor(person.id);
  const takeOn = takeOnStatus(person.id);
  const takeOnProgress = completeness(details);
  const canEdit = viewer.role === "ADMIN";

  const name = `${person.first_name} ${person.last_name}`;
  const tabs = [
    { key: "overview", label: "Overview" },
    { key: "leave", label: "Leave" },
    { key: "documents", label: "Documents" },
    { key: "take-on", label: takeOn === "SUBMITTED" ? "Take-on form ●" : "Take-on form" },
    ...(canEdit ? [{ key: "edit", label: "Edit record" }] : []),
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title={name}
        subtitle={`${person.employee_number} · ${person.job_title || "No job title"}${person.department ? ` · ${person.department}` : ""}`}
        action={
          <div className="flex items-center gap-2">
            <Link href={`/admin/staff/${person.id}/documents`} className="btn-secondary">
              File a document
            </Link>
            <Link href="/admin/staff" className="btn-secondary">
              Back
            </Link>
          </div>
        }
      />

      {created ? (
        <Alert tone="success">
          <p className="font-semibold">{name}&rsquo;s account has been created.</p>
          {created === "id" ? (
            <p className="mt-1">
              Their password is their identity number, per company policy. They find their name on the sign-in
              page and enter it.
            </p>
          ) : (
            <p className="mt-1">
              No identity number was given, so a temporary password stands in:{" "}
              <code className="rounded bg-white/70 px-1.5 py-0.5 font-mono font-bold">{created}</code>. Hand it over
              in person. Once their identity number is on record, set their password to it from this page.
              {person.email.endsWith("@avemel.local")
                ? ` They have no mailbox, so they sign in with ${person.employee_number}.`
                : ""}
            </p>
          )}
        </Alert>
      ) : null}

      {warnings.length > 0 ? (
        <Alert tone="warn">
          {warnings.length} active warning letter{warnings.length === 1 ? "" : "s"} on file — the most recent from{" "}
          {formatDate(warnings[0].uploaded_at.slice(0, 10))}.
        </Alert>
      ) : null}

      <div className="card p-4">
        <div className="flex flex-wrap items-center gap-4">
          <Avatar name={name} size={60} />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge value={person.role} />
              <Badge value={person.status === "ACTIVE" ? "APPROVED" : person.status} label={person.status.replace("_", " ").toLowerCase()} />
              {person.division_name ? (
                <span className="chip text-white" style={{ background: person.division_colour ?? "#0f766e" }}>
                  {person.division_name}
                </span>
              ) : null}
              <span className="chip bg-ink-100 text-ink-700">{person.employment_type.replace("_", " ").toLowerCase()}</span>
              <span className="chip bg-ink-100 text-ink-700">paid {person.pay_basis.toLowerCase()}</span>
              <span className={`chip ${person.work_days_per_week === 6 ? "bg-amber-100 text-amber-800" : "bg-ink-100 text-ink-700"}`}>
                {person.work_days_per_week}-day week
              </span>
              <span className="chip bg-ink-100 text-ink-700">
                {person.ordinary_hours_per_day}h a day · {person.ordinary_hours_per_week}h a week
              </span>
            </div>
            <dl className="mt-3 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2 lg:grid-cols-4">
              <Row label="Email" value={person.email} />
              <Row label="Phone" value={person.phone || "—"} />
              <Row label="Reports to" value={person.manager_name ?? "—"} />
              <Row label="Started" value={formatDate(person.start_date)} />
              <Row label="Years of service" value={serviceLabel(person.start_date)} />
              <Row label="Date of birth" value={formatDate(person.date_of_birth)} />
              <Row label="Emergency contact" value={person.emergency_contact_name || "—"} />
              <Row label="Emergency number" value={person.emergency_contact_phone || "—"} />
              <Row label="Probation ends" value={formatDate(person.probation_end_date)} />
            </dl>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {tabs.map((t) => (
          <Link
            key={t.key}
            href={`/admin/staff/${person.id}?tab=${t.key}`}
            className={`rounded-lg px-3 py-1.5 text-sm font-medium transition ${
              tab === t.key ? "bg-brand-700 text-white" : "bg-white text-ink-600 ring-1 ring-ink-200 hover:bg-ink-50"
            }`}
          >
            {t.label}
          </Link>
        ))}
      </div>

      {tab === "overview" ? (
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatTile label="Attendance, 90 days" value={`${stats.attendanceRate}%`} tone="brand" />
            <StatTile label="Days absent" value={stats.absent} tone={stats.absent > 3 ? "bad" : "default"} />
            <StatTile label="Sick days" value={stats.sick} tone={stats.sick > 5 ? "warn" : "default"} />
            <StatTile
              label="Overtime hours"
              value={stats.overtimeHours}
              hint={`beyond ${stats.ordinaryHoursPerDay}h a day`}
              tone={stats.overtimeHours > 20 ? "warn" : "default"}
            />
          </div>

          <div className="grid gap-5 lg:grid-cols-2">
            <Card title="Leave balances" padded={false}>
              <ul className="divide-y divide-ink-100">
                {balances
                  .filter((b) => b.balance !== 0 || b.accrued !== 0 || b.entitlement > 0)
                  .map((b) => (
                    <li key={b.leaveType.id} className="flex items-center justify-between gap-3 px-4 py-3">
                      <div>
                        <p className="flex items-center gap-2 text-sm font-medium text-ink-800">
                          <span className="h-2.5 w-2.5 rounded-full" style={{ background: b.leaveType.colour }} />
                          {b.leaveType.name}
                        </p>
                        <p className="mt-0.5 text-xs text-ink-500">
                          {b.opening} brought forward · {b.accrued} accrued · {b.taken} taken
                          {b.entitlement > 0 ? ` · ${b.entitlement} a year` : ""}
                          {b.cycle
                            ? ` · cycle ${formatDate(b.cycle.start)} – ${formatDate(b.cycle.end)}${
                                b.cycleForfeits ? ", then forfeited" : ", carries over"
                              }`
                            : ""}
                        </p>
                        {b.expiry ? (
                          <p className="mt-0.5 text-xs font-medium text-amber-700">
                            {b.expiry.days} day{b.expiry.days === 1 ? "" : "s"} expire on{" "}
                            {formatDate(b.expiry.on)}
                          </p>
                        ) : null}
                      </div>
                      <span className="text-lg font-bold tabular-nums text-ink-900">{b.available}</span>
                    </li>
                  ))}
              </ul>
            </Card>

            <Card title="Loans and advances" padded={false}>
              {personLoans.length === 0 ? (
                <EmptyState title="None on record" />
              ) : (
                <ul className="divide-y divide-ink-100">
                  {personLoans.map((l) => (
                    <li key={l.id}>
                      <Link href={`/admin/loans/${l.id}`} className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-ink-50">
                        <div>
                          <p className="text-sm font-medium text-ink-800">
                            {l.kind === "SALARY_ADVANCE" ? "Salary advance" : "Staff loan"} · {l.reference}
                          </p>
                          <p className="mt-0.5 text-xs text-ink-500">
                            <Money amount={l.amount_approved ?? l.amount_requested} />
                            {l.status === "ACTIVE" ? (
                              <>
                                {" · "}
                                <Money amount={l.outstanding} /> outstanding
                              </>
                            ) : null}
                          </p>
                        </div>
                        <Badge value={l.status} />
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>

          {canEdit ? (
            <div className="grid gap-5 lg:grid-cols-2">
              <BalanceAdjuster
                userId={person.id}
                types={balances.map((b) => ({ id: b.leaveType.id, name: b.leaveType.name, balance: b.balance }))}
              />
              <PasswordReset userId={person.id} name={name} hasIdNumber={Boolean(person.id_number)} />
            </div>
          ) : null}
        </div>
      ) : null}

      {tab === "leave" ? (
        <div className="space-y-5">
          <Card title={`Leave requests (${requests.length})`} padded={false}>
            {requests.length === 0 ? (
              <EmptyState title="No leave requests" />
            ) : (
              <TableScroll>
                <table className="w-full min-w-[640px]">
                  <thead className="border-b border-ink-200 bg-ink-50">
                    <tr>
                      <Th>Reference</Th>
                      <Th>Type</Th>
                      <Th>Dates</Th>
                      <Th className="text-right">Days</Th>
                      <Th>Status</Th>
                      <Th>{""}</Th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-ink-100">
                    {requests.map((r) => (
                      <tr key={r.id}>
                        <Td className="text-ink-500">{r.reference}</Td>
                        <Td>{r.leave_type_name}</Td>
                        <Td className="whitespace-nowrap">
                          {formatDate(r.start_date)} – {formatDate(r.end_date)}
                        </Td>
                        <Td className="text-right tabular-nums">{r.working_days}</Td>
                        <Td>
                          <Badge value={r.status} />
                        </Td>
                        <Td className="text-right">
                          <Link href={`/admin/leave/${r.id}`} className="text-xs font-semibold text-brand-700 hover:underline">
                            Open
                          </Link>
                        </Td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableScroll>
            )}
          </Card>

          <Card title="Leave ledger — how the balance was reached" padded={false}>
            <TableScroll>
              <table className="w-full min-w-[600px]">
                <thead className="border-b border-ink-200 bg-ink-50">
                  <tr>
                    <Th>Date</Th>
                    <Th>Leave type</Th>
                    <Th>Movement</Th>
                    <Th className="text-right">Days</Th>
                    <Th>Description</Th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-ink-100">
                  {ledger.map((row) => (
                    <tr key={row.id}>
                      <Td className="whitespace-nowrap">{formatDate(row.effective_date)}</Td>
                      <Td>{row.leave_type_name}</Td>
                      <Td>
                        <span className="chip bg-ink-100 text-ink-700">{row.entry_type.toLowerCase()}</span>
                      </Td>
                      <Td className={`text-right font-semibold tabular-nums ${row.days < 0 ? "text-red-700" : "text-emerald-700"}`}>
                        {row.days > 0 ? "+" : ""}
                        {row.days}
                      </Td>
                      <Td className="text-ink-500">{row.description}</Td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableScroll>
          </Card>
        </div>
      ) : null}

      {tab === "documents" ? (
        <Card
          title={`Documents on file (${docs.length})`}
          action={
            <Link href={`/admin/staff/${person.id}/documents`} className="text-xs font-semibold text-brand-700 hover:underline">
              File a new one
            </Link>
          }
          padded={false}
        >
          {docs.length === 0 ? (
            <EmptyState
              title="Nothing on file"
              hint="File their contract, letter of employment and payslips here."
              action={
                <Link href={`/admin/staff/${person.id}/documents`} className="btn-primary">
                  File a document
                </Link>
              }
            />
          ) : (
            <ul className="divide-y divide-ink-100">
              {docs.map((doc) => (
                <li key={doc.id} className="flex items-center justify-between gap-3 px-4 py-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-ink-800">{doc.title}</p>
                    <p className="mt-0.5 text-xs text-ink-500">
                      {CATEGORY_LABELS[doc.category]} · filed {formatDateTime(doc.uploaded_at)}
                      {doc.uploaded_by_name ? ` by ${doc.uploaded_by_name}` : ""}
                      {doc.staff_visible === 0 ? " · not visible to the employee" : ""}
                    </p>
                    {doc.requires_acknowledgement === 1 ? (
                      <p className="mt-1 text-xs">
                        {doc.acknowledged_at ? (
                          <span className="text-emerald-700">
                            Acknowledged {formatDateTime(doc.acknowledged_at)}
                            {doc.acknowledgement_note ? ` — “${doc.acknowledgement_note}”` : ""}
                          </span>
                        ) : (
                          <span className="font-semibold text-amber-700">Not yet acknowledged</span>
                        )}
                      </p>
                    ) : null}
                  </div>
                  <a
                    href={`/api/documents/${doc.id}`}
                    target="_blank"
                    rel="noreferrer"
                    className="btn-secondary shrink-0 !px-3 !py-1.5 !text-xs"
                  >
                    <IconDownload className="h-3.5 w-3.5" />
                    Open
                  </a>
                </li>
              ))}
            </ul>
          )}
        </Card>
      ) : null}

      {tab === "take-on" ? (
        <div className="space-y-5">
          <TakeOnReview
            userId={person.id}
            name={person.first_name}
            status={takeOn}
            canDecide={takeOn === "SUBMITTED"}
          />

          {takeOn === "NOT_STARTED" ? (
            <Card>
              <EmptyState
                title="Nothing submitted yet"
                hint={`${person.first_name} is prompted to complete the take-on form every time they open the app.`}
              />
            </Card>
          ) : (
            <>
              {takeOn === "DRAFT" ? (
                <Card>
                  <div className="flex flex-wrap items-center gap-3">
                    <div className="h-2 w-40 overflow-hidden rounded-full bg-ink-200">
                      <div className="h-full rounded-full bg-brand-600" style={{ width: `${takeOnProgress.percent}%` }} />
                    </div>
                    <span className="text-sm text-ink-600">
                      {takeOnProgress.answered} of {takeOnProgress.total} required answers so far
                    </span>
                  </div>
                </Card>
              ) : null}

              <Card title="What they submitted">
                <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
                  {([
                    ["Full names", details?.full_names],
                    ["Preferred name", details?.preferred_name],
                    ["Identity document", details?.id_type?.replace("_", " ").toLowerCase()],
                    ["Identity number", details?.id_number],
                    ["Date of birth", details?.date_of_birth ? formatDate(details.date_of_birth) : ""],
                    ["Nationality", details?.nationality],
                    ["Gender", details?.gender],
                    ["Marital status", details?.marital_status],
                    ["Cellphone", details?.cell_number],
                    ["Other number", details?.alternate_number],
                    ["Personal email", details?.personal_email],
                    ["Home address", details?.physical_address],
                    ["Postal address", details?.postal_address],
                    ["Next of kin", details?.kin_name],
                    ["Relationship", details?.kin_relationship],
                    ["Their number", details?.kin_phone],
                    ["Tax reference", details?.tax_number],
                    ["UIF reference", details?.uif_reference],
                    ["Medical aid", details?.medical_aid_scheme],
                    ["Medical aid number", details?.medical_aid_number],
                    ["Provident fund", details?.provident_fund_number],
                    ["Bank", details?.bank_name],
                    ["Account number", details?.bank_account_number],
                    ["Branch code", details?.bank_branch_code],
                    ["Account type", details?.bank_account_type],
                    ["Account holder", details?.bank_account_holder],
                    ["Licence code", details?.drivers_licence_code],
                    ["Licence expires", details?.drivers_licence_expiry ? formatDate(details.drivers_licence_expiry) : ""],
                    ["PDP expires", details?.pdp_expiry ? formatDate(details.pdp_expiry) : ""],
                    ["Highest qualification", details?.highest_qualification],
                    ["Other skills", details?.other_skills],
                  ] as [string, string | null | undefined][]).map(([label, value]) => (
                    <div key={label}>
                      <dt className="text-xs font-medium uppercase tracking-wide text-ink-500">{label}</dt>
                      <dd className="mt-0.5 whitespace-pre-wrap text-sm text-ink-800">{value || "—"}</dd>
                    </div>
                  ))}
                </dl>

                {details?.verified_at ? (
                  <p className="mt-5 border-t border-ink-100 pt-4 text-sm text-ink-600">
                    Verified on {formatDateTime(details.verified_at)}.
                    {details.review_note ? ` “${details.review_note}”` : ""}
                  </p>
                ) : null}
                {details?.status === "RETURNED" && details.review_note ? (
                  <p className="mt-5 border-t border-ink-100 pt-4 text-sm text-amber-700">
                    Sent back: “{details.review_note}”
                  </p>
                ) : null}
              </Card>
            </>
          )}
        </div>
      ) : null}

      {tab === "edit" && canEdit ? (
        <div className="max-w-3xl">
          <StaffForm
            mode="edit"
            divisions={divisions().map((d) => ({ id: d.id, name: d.name }))}
            managers={staff()
              .filter((p) => p.id !== person.id)
              .map((p) => ({ id: p.id, name: `${p.first_name} ${p.last_name}` }))}
            departments={departments()}
            values={{
              id: person.id,
              employeeNumber: person.employee_number,
              firstName: person.first_name,
              lastName: person.last_name,
              email: person.email,
              role: person.role,
              divisionId: person.division_id,
              payBasis: person.pay_basis,
              workDaysPerWeek: person.work_days_per_week,
              restDays: person.rest_days ?? "",
              worksRoster: person.works_roster === 1,
              annualLeaveDays: person.annual_leave_days ?? 0,
              ordinaryHoursPerDay: person.ordinary_hours_per_day,
              ordinaryHoursPerWeek: person.ordinary_hours_per_week,
              jobTitle: person.job_title,
              department: person.department,
              managerId: person.manager_id,
              phone: person.phone,
              dateOfBirth: person.date_of_birth ?? "",
              idNumber: person.id_number,
              emergencyContactName: person.emergency_contact_name,
              emergencyContactPhone: person.emergency_contact_phone,
              basicSalary: person.basic_salary,
              startDate: person.start_date,
              probationEndDate: person.probation_end_date ?? "",
              employmentType: person.employment_type,
              status: person.status,
              endDate: person.end_date ?? "",
            }}
          />
        </div>
      ) : null}
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs uppercase tracking-wide text-ink-500">{label}</dt>
      <dd className="truncate font-medium text-ink-800">{value}</dd>
    </div>
  );
}
