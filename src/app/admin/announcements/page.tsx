import { requireManager } from "@/lib/auth";
import { ANNOUNCEMENT_COLOURS, ANNOUNCEMENT_LABELS, announcements, readReceipts } from "@/lib/announcements";
import { headcount } from "@/lib/users";
import { formatDateTime } from "@/lib/dates";
import { Card, EmptyState, PageHeader } from "@/components/ui";
import { IconPin } from "@/components/icons";
import { AnnouncementComposer, ReadReceipts } from "./composer";
import { removeAnnouncement } from "./actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Announcements · Avemel" };

export default async function AdminAnnouncementsPage() {
  const user = await requireManager();
  const items = announcements(user.id, true);
  const staffCount = headcount().active;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Announcements"
        subtitle="Post company news and policy notices. Everyone sees them in the staff app, and you can see who has opened each one."
      />

      <AnnouncementComposer />

      <Card title={`Posted (${items.length})`} padded={false}>
        {items.length === 0 ? (
          <EmptyState title="Nothing posted yet" />
        ) : (
          <ul className="divide-y divide-ink-100">
            {items.map((a) => {
              const receipts = readReceipts(a.id);
              const read = receipts.filter((r) => r.read_at !== null);

              return (
                <li key={a.id} className="p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="mb-1.5 flex flex-wrap items-center gap-2">
                        <span className="chip text-white" style={{ background: ANNOUNCEMENT_COLOURS[a.category] }}>
                          {ANNOUNCEMENT_LABELS[a.category]}
                        </span>
                        {a.pinned ? (
                          <span className="chip bg-amber-100 text-amber-800">
                            <IconPin className="h-3 w-3" />
                            Pinned
                          </span>
                        ) : null}
                        {a.expires_at ? (
                          <span className="chip bg-ink-100 text-ink-700">Expires {a.expires_at}</span>
                        ) : null}
                      </div>
                      <h3 className="text-base font-semibold text-ink-900">{a.title}</h3>
                      <p className="mt-1 line-clamp-2 text-sm text-ink-600">{a.body}</p>
                      <p className="mt-1.5 text-xs text-ink-500">
                        {a.author_name ?? "Avemel"} · {formatDateTime(a.published_at)}
                      </p>
                    </div>

                    <form action={removeAnnouncement}>
                      <input type="hidden" name="id" value={a.id} />
                      <button type="submit" className="text-xs font-semibold text-red-600 hover:underline">
                        Delete
                      </button>
                    </form>
                  </div>

                  <ReadReceipts
                    read={read.length}
                    total={staffCount}
                    unread={receipts.filter((r) => r.read_at === null).map((r) => `${r.first_name} ${r.last_name}`)}
                  />
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </div>
  );
}
