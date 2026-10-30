import { requireUser } from "@/lib/auth";
import { unreadCount } from "@/lib/announcements";
import { pendingAcknowledgements } from "@/lib/documents";
import { unreadMessageCount } from "@/lib/messages";
import { StaffNav, type NavItem } from "@/components/nav";
import { IconChat, IconDocs, IconHome, IconMegaphone, IconClock } from "@/components/icons";

export default async function StaffLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  const unread = unreadCount(user.id);
  const toSign = pendingAcknowledgements(user.id).length;
  const unreadMessages = unreadMessageCount(user.id);

  // Five tabs fit a thumb. Messages earns its place over the calendar, which
  // stays a tap away from the home screen and the top bar on a wide screen.
  const items: NavItem[] = [
    { href: "/staff", label: "Home", short: "Home" },
    { href: "/staff/messages", label: "Messages", short: "Chat", badge: unreadMessages },
    { href: "/staff/leave", label: "Leave", short: "Leave" },
    { href: "/staff/documents", label: "Documents", short: "Docs", badge: toSign },
    { href: "/staff/announcements", label: "Announcements", short: "News", badge: unread },
  ];

  const icons = [
    <IconHome key="h" />,
    <IconChat key="m" />,
    <IconClock key="l" />,
    <IconDocs key="d" />,
    <IconMegaphone key="a" />,
  ];

  const roleLabel =
    user.role === "ADMIN" ? "Administrator" : user.role === "MANAGER" ? "Manager" : user.job_title || "Staff";

  return (
    <div className="min-h-dvh">
      <StaffNav items={items} name={`${user.first_name} ${user.last_name}`} role={roleLabel} icons={icons} />
      {/* Bottom padding clears the mobile tab bar. */}
      <main className="mx-auto max-w-5xl px-4 pb-24 pt-5 sm:pb-10">{children}</main>
    </div>
  );
}
