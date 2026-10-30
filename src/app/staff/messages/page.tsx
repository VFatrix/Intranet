import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { conversationsFor } from "@/lib/messages";
import { formatDateTime } from "@/lib/dates";
import { Avatar, Card, EmptyState, PageHeader } from "@/components/ui";
import { IconPlus, IconUsers } from "@/components/icons";

export const dynamic = "force-dynamic";
export const metadata = { title: "Messages · Avemel" };

export default async function MessagesPage() {
  const user = await requireUser();
  const conversations = conversationsFor(user.id);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Messages"
        subtitle="Direct messages and groups. New messages arrive as they are sent."
        action={
          <Link href="/staff/messages/new" className="btn-primary">
            <IconPlus className="h-4 w-4" />
            New message
          </Link>
        }
      />

      <Card padded={false}>
        {conversations.length === 0 ? (
          <EmptyState
            title="No conversations yet"
            hint="Message a colleague directly, or start a group for your team."
            action={
              <Link href="/staff/messages/new" className="btn-primary">
                Start one
              </Link>
            }
          />
        ) : (
          <ul className="divide-y divide-ink-100">
            {conversations.map((c) => (
              <li key={c.id}>
                <Link
                  href={`/staff/messages/${c.id}`}
                  className={`flex items-center gap-3 px-4 py-3 transition hover:bg-ink-50 ${c.unread > 0 ? "bg-brand-50/60" : ""}`}
                >
                  {c.kind === "GROUP" ? (
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-ink-200 text-ink-600">
                      <IconUsers className="h-5 w-5" />
                    </span>
                  ) : (
                    <Avatar name={c.title} size={40} />
                  )}

                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-2">
                      <p className={`truncate text-sm ${c.unread > 0 ? "font-bold text-ink-900" : "font-medium text-ink-800"}`}>
                        {c.title}
                        {c.kind === "GROUP" ? (
                          <span className="ml-1.5 text-xs font-normal text-ink-400">{c.member_count} people</span>
                        ) : null}
                      </p>
                      {c.last_message_at ? (
                        <span className="shrink-0 text-xs text-ink-400">{formatDateTime(c.last_message_at)}</span>
                      ) : null}
                    </div>
                    <p className={`mt-0.5 truncate text-sm ${c.unread > 0 ? "text-ink-800" : "text-ink-500"}`}>
                      {c.last_message_preview
                        ? `${c.kind === "GROUP" && c.last_sender_name ? `${c.last_sender_name}: ` : ""}${c.last_message_preview}`
                        : "No messages yet"}
                    </p>
                  </div>

                  {c.unread > 0 ? (
                    <span className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-avemel-500 px-1.5 text-[11px] font-bold text-white">
                      {c.unread > 99 ? "99+" : c.unread}
                    </span>
                  ) : null}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
