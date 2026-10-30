import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { balancesFor, workWeekOf } from "@/lib/leave";
import { publicHolidays, workingSaturdays } from "@/lib/dates";
import { PageHeader } from "@/components/ui";
import { LeaveApplicationForm, type FormLeaveType } from "./leave-form";

export const dynamic = "force-dynamic";
export const metadata = { title: "Apply for leave · Avemel" };

export default async function NewLeavePage() {
  const user = await requireUser();
  const workWeek = workWeekOf(user.id);

  const types: FormLeaveType[] = balancesFor(user.id).map((b) => ({
    id: b.leaveType.id,
    code: b.leaveType.code,
    name: b.leaveType.name,
    description: b.leaveType.description,
    requiresDocument: b.leaveType.requires_document === 1,
    available: b.available,
    entitlement: b.entitlement,
    allowNegative: b.leaveType.allow_negative === 1,
    colour: b.leaveType.colour,
  }));

  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader
        title="Leave application form"
        subtitle={`Complete every section. Your manager sees the request as soon as you submit it. You are on a ${
          workWeek === 6 ? "six" : "five"
        }-day working week.`}
        action={
          <Link href="/staff/leave" className="btn-secondary">
            Back
          </Link>
        }
      />

      <LeaveApplicationForm
        types={types}
        defaultContact={user.phone}
        workWeek={workWeek}
        workingDayLookup={{
          holidays: Object.fromEntries(publicHolidays()),
          extraWorkingDays: [...workingSaturdays()],
        }}
      />
    </div>
  );
}
