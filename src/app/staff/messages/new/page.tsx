import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { messageableStaff } from "@/lib/messages";
import { isBackOffice } from "@/lib/auth";
import { Alert, PageHeader } from "@/components/ui";
import { NewConversation } from "./picker";

export const dynamic = "force-dynamic";
export const metadata = { title: "New message · Avemel" };

export default async function NewMessagePage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const user = await requireUser();
  const { error } = await searchParams;
  const people = messageableStaff(user.id);

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <PageHeader
        title="New message"
        subtitle="Message one person directly, or start a group."
        action={
          <Link href="/staff/messages" className="btn-secondary">
            Back
          </Link>
        }
      />

      {error ? <Alert tone="error">That conversation could not be started.</Alert> : null}

      <NewConversation people={people} canCreateGroups={isBackOffice(user.role)} />
    </div>
  );
}
