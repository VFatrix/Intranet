import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { AFFORDABILITY_CEILING, checkAffordability } from "@/lib/loans";
import { PageHeader } from "@/components/ui";
import { LoanRequestForm } from "./loan-form";

export const dynamic = "force-dynamic";
export const metadata = { title: "Request a loan or advance · Avemel" };

export default async function NewLoanPage() {
  const user = await requireUser();
  const check = checkAffordability(user.id, 0);

  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader
        title="Loan or salary advance"
        subtitle="This request goes directly to management. You will see the decision, and the repayment schedule if it is approved."
        action={
          <Link href="/staff/loans" className="btn-secondary">
            Back
          </Link>
        }
      />

      <LoanRequestForm
        basicSalary={check.basicSalary}
        existingMonthly={check.existingMonthly}
        ceilingPct={AFFORDABILITY_CEILING}
      />
    </div>
  );
}
