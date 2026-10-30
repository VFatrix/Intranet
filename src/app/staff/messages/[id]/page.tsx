import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { conversation, markRead, membersOf, messagesIn } from "@/lib/messages";
import { Avatar } from "@/components/ui";
import { IconUsers } from "@/components/icons";
import { Thread } from "./thread";

export const dynamic = "force-dynamic";

export default async function ConversationPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  const conversationId = Number(id);

  // Membership is checked here; a non-member sees a 404, not a locked page.
  const summary = conversation(conversationId, user.id);
  if (!summary) notFound();

  const initial = messagesIn(conversationId, user.id);
  const members = membersOf(conversationId);
  markRead(conversationId, user.id);

  return (
    <div className="-mx-4 flex h-[calc(100dvh-8.5rem)] flex-col sm:mx-0 sm:h-[calc(100dvh-7rem)] sm:rounded-xl sm:border sm:border-ink-200 sm:bg-white sm:shadow-sm">
      <header className="flex items-center gap-3 border-b border-ink-200 bg-white px-4 py-3 sm:rounded-t-xl">
        <Link href="/staff/messages" className="rounded-lg p-1.5 text-ink-500 hover:bg-ink-100" aria-label="Back to messages">
          ←
        </Link>
        {summary.kind === "GROUP" ? (
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-ink-200 text-ink-600">
            <IconUsers className="h-4 w-4" />
          </span>
        ) : (
          <Avatar name={summary.title} size={36} />
        )}
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-sm font-semibold text-ink-900">{summary.title}</h1>
          <p className="truncate text-xs text-ink-500">
            {summary.kind === "GROUP"
              ? members.map((m) => m.first_name).join(", ")
              : (members.find((m) => m.id !== user.id)?.job_title ?? "")}
          </p>
        </div>
      </header>

      <Thread
        conversationId={conversationId}
        currentUserId={user.id}
        isAdmin={user.role === "ADMIN"}
        isGroup={summary.kind === "GROUP"}
        initial={initial}
      />
    </div>
  );
}
