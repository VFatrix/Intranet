import Link from "next/link";
import { requireManager } from "@/lib/auth";
import { departments, divisions, headcountByDivision, staff } from "@/lib/users";
import { formatDate } from "@/lib/dates";
import { Avatar, Badge, Card, EmptyState, PageHeader, TableScroll, Td, Th } from "@/components/ui";
import { IconPlus } from "@/components/icons";

export const dynamic = "force-dynamic";
export const metadata = { title: "Staff directory · Avemel" };

export default async function StaffDirectoryPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; division?: string; department?: string; all?: string }>;
}) {
  const user = await requireManager();
  const params = await searchParams;

  const divisionId = Number(params.division) || undefined;
  const people = staff({
    search: params.q,
    divisionId,
    department: params.department,
    includeTerminated: params.all === "1",
  });

  const allDivisions = divisions();
  const counts = headcountByDivision();
  const depts = departments();

  return (
    <div className="space-y-5">
      <PageHeader
        title="Staff directory"
        subtitle={`${people.length} of ${counts.reduce((s, c) => s + c.headcount, 0)} employees across Avemel Group.`}
        action={
          user.role === "ADMIN" ? (
            <div className="flex gap-2">
              <Link href="/admin/staff/import" className="btn-secondary">
                Import from a file
              </Link>
              <Link href="/admin/staff/new" className="btn-primary">
                <IconPlus className="h-4 w-4" />
                Add an employee
              </Link>
            </div>
          ) : null
        }
      />

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {counts.map((d) => (
          <Link
            key={d.id}
            href={divisionId === d.id ? "/admin/staff" : `/admin/staff?division=${d.id}`}
            className={`card p-4 transition hover:shadow ${divisionId === d.id ? "ring-2 ring-brand-500" : ""}`}
          >
            <div className="flex items-center gap-2">
              <span className="h-2.5 w-2.5 rounded-full" style={{ background: d.colour }} />
              <span className="truncate text-xs font-medium text-ink-600">{d.name}</span>
            </div>
            <p className="mt-1.5 text-2xl font-bold tabular-nums text-ink-900">{d.headcount}</p>
          </Link>
        ))}
      </div>

      <Card padded={false}>
        <form method="get" className="flex flex-wrap gap-2 border-b border-ink-200 p-3">
          <input
            name="q"
            defaultValue={params.q}
            placeholder="Search name, email or employee number"
            className="field min-w-48 flex-1"
          />
          <select name="division" defaultValue={params.division ?? ""} className="field !w-auto">
            <option value="">All divisions</option>
            {allDivisions.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
          <select name="department" defaultValue={params.department ?? ""} className="field !w-auto">
            <option value="">All departments</option>
            {depts.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
          <label className="flex items-center gap-2 px-1 text-sm text-ink-600">
            <input type="checkbox" name="all" value="1" defaultChecked={params.all === "1"} className="h-4 w-4 accent-brand-700" />
            Include past staff
          </label>
          <button type="submit" className="btn-primary">
            Search
          </button>
        </form>

        {people.length === 0 ? (
          <EmptyState title="Nobody matches" hint="Try a different search or clear the filters." />
        ) : (
          <TableScroll>
            <table className="w-full min-w-[880px]">
              <thead className="border-b border-ink-200 bg-ink-50">
                <tr>
                  <Th>Employee</Th>
                  <Th>Division</Th>
                  <Th>Job title</Th>
                  <Th>Department</Th>
                  <Th>Reports to</Th>
                  <Th>Started</Th>
                  <Th>Role</Th>
                  <Th>{""}</Th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ink-100">
                {people.map((p) => (
                  <tr key={p.id} className={`hover:bg-ink-50 ${p.status === "TERMINATED" ? "opacity-50" : ""}`}>
                    <td className="px-3 py-2.5">
                      <div className="flex items-center gap-2.5">
                        <Avatar name={`${p.first_name} ${p.last_name}`} size={32} />
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium text-ink-900">
                            {p.first_name} {p.last_name}
                          </p>
                          <p className="truncate text-xs text-ink-500">{p.employee_number}</p>
                        </div>
                      </div>
                    </td>
                    <Td>
                      {p.division_name ? (
                        <span className="chip text-white" style={{ background: p.division_colour ?? "#0f766e" }}>
                          {p.division_code}
                        </span>
                      ) : (
                        <span className="text-ink-400">—</span>
                      )}
                    </Td>
                    <Td>{p.job_title || "—"}</Td>
                    <Td>{p.department || "—"}</Td>
                    <Td className="text-ink-500">{p.manager_name ?? "—"}</Td>
                    <Td className="whitespace-nowrap">{formatDate(p.start_date)}</Td>
                    <Td>
                      <Badge value={p.role} />
                    </Td>
                    <Td className="text-right">
                      <Link href={`/admin/staff/${p.id}`} className="text-xs font-semibold text-brand-700 hover:underline">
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
    </div>
  );
}
