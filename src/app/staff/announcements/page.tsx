import { requireUser } from "@/lib/auth";
import { ANNOUNCEMENT_COLOURS, ANNOUNCEMENT_LABELS, announcements, markRead } from "@/lib/announcements";
import { formatDateTime } from "@/lib/dates";
import { Avatar, Card, EmptyState, PageHeader } from "@/components/ui";
import { IconPin } from "@/components/icons";

export const dynamic = "force-dynamic";
export const metadata = { title: "Announcements · Avemel" };

export default async function StaffAnnouncementsPage() {
  const user = await requireUser();
  const items = announcements(user.id);

  // Opening the list counts as reading, which is what read receipts mean here.
  for (const a of items) markRead(a.id, user.id);

  return (
    <div className="space-y-5">
      <PageHeader title="Announcements" subtitle="Company news, policy notices and anything else staff need to know." />

      {items.length === 0 ? (
        <Card>
          <EmptyState title="Nothing posted yet" hint="Announcements from management will appear here." />
        </Card>
      ) : (
        <div className="space-y-4">
          {items.map((a) => (
            <article key={a.id} id={`a${a.id}`} className="card scroll-mt-20 p-4 sm:p-5">
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <span className="chip text-white" style={{ background: ANNOUNCEMENT_COLOURS[a.category] }}>
                  {ANNOUNCEMENT_LABELS[a.category]}
                </span>
                {a.pinned ? (
                  <span className="chip bg-amber-100 text-amber-800">
                    <IconPin className="h-3 w-3" />
                    Pinned
                  </span>
                ) : null}
                {!a.has_read ? <span className="chip bg-brand-100 text-brand-800">New</span> : null}
              </div>

              <h2 className="text-lg font-bold leading-snug text-ink-900">{a.title}</h2>

              <div className="mt-3 space-y-3 text-[15px] leading-relaxed text-ink-700">
                {a.body.split("\n\n").map((para, i) => (
                  <p key={i} className="whitespace-pre-wrap">
                    {para}
                  </p>
                ))}
              </div>

              <footer className="mt-4 flex items-center gap-2.5 border-t border-ink-100 pt-3">
                <Avatar name={a.author_name ?? "Avemel"} size={28} />
                <span className="text-xs text-ink-500">
                  {a.author_name ?? "Avemel"} · {formatDateTime(a.published_at)}
                </span>
              </footer>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
