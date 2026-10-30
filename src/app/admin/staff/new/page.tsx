import Link from "next/link";
import { requireAdmin } from "@/lib/auth";
import { departments, divisions, nextEmployeeNumber, staff } from "@/lib/users";
import { today } from "@/lib/dates";
import { Alert, PageHeader } from "@/components/ui";
import { StaffForm } from "../staff-form";

export const dynamic = "force-dynamic";
export const metadata = { title: "Add an employee · Avemel" };

export default async function NewStaffPage() {
  await requireAdmin();

  const managers = staff().map((p) => ({ id: p.id, name: `${p.first_name} ${p.last_name}` }));

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader
        title="Add an employee"
        subtitle="Creates their account and starts their leave accrual from the start date."
        action={
          <Link href="/admin/staff" className="btn-secondary">
            Back
          </Link>
        }
      />

      <div className="mb-5">
        <Alert tone="info">
          Adding people one at a time is fine for a new joiner. To load a whole payroll, put the roster in a CSV and run{" "}
          <code className="rounded bg-white/60 px-1 py-0.5 font-mono text-xs">npm run staff:import</code> — it matches on
          employee number, so it can be re-run safely as payroll changes.
        </Alert>
      </div>

      <StaffForm
        mode="create"
        divisions={divisions().map((d) => ({ id: d.id, name: d.name }))}
        managers={managers}
        departments={departments()}
        values={{
          employeeNumber: nextEmployeeNumber(),
          firstName: "",
          lastName: "",
          email: "",
          role: "STAFF",
          divisionId: divisions()[0]?.id ?? null,
          payBasis: "MONTHLY",
          workDaysPerWeek: 5,
          restDays: "",
          worksRoster: false,
          annualLeaveDays: 0,
          ordinaryHoursPerDay: 9,
          ordinaryHoursPerWeek: 45,
          jobTitle: "",
          department: "",
          managerId: null,
          phone: "",
          dateOfBirth: "",
          idNumber: "",
          emergencyContactName: "",
          emergencyContactPhone: "",
          basicSalary: 0,
          startDate: today(),
          probationEndDate: "",
          employmentType: "PERMANENT",
          status: "ACTIVE",
          endDate: "",
        }}
      />
    </div>
  );
}
