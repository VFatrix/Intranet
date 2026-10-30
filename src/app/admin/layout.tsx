import { requireManager } from "@/lib/auth";
import { pendingLeaveCount } from "@/lib/leave";
import { pendingLoanCount } from "@/lib/loans";
import { awaitingVerificationCount } from "@/lib/take-on";
import { pendingRegistrationCount } from "@/lib/registrations";
import { unreadMessageCount } from "@/lib/messages";
import { AdminNav } from "@/components/nav";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const user = await requireManager();
  const leave = pendingLeaveCount();
  const loans = pendingLoanCount();
  const takeOn = awaitingVerificationCount();
  const newStarters = pendingRegistrationCount();
  const messages = unreadMessageCount(user.id);

  const groups = [
    {
      heading: "Overview",
      items: [{ href: "/admin", label: "Dashboard" }],
    },
    {
      heading: "Daily",
      items: [
        { href: "/admin/attendance", label: "Attendance register" },
        { href: "/admin/calendar", label: "Leave calendar" },
      ],
    },
    {
      heading: "Requests",
      items: [
        { href: "/admin/leave", label: "Leave requests", badge: leave },
        { href: "/admin/loans", label: "Loans and advances", badge: loans },
      ],
    },
    {
      heading: "People",
      items: [
        { href: "/admin/staff", label: "Staff directory" },
        { href: "/admin/registrations", label: "New registrations", badge: newStarters },
        { href: "/admin/take-on", label: "Take-on forms", badge: takeOn },
        { href: "/admin/balances", label: "Leave balances" },
        { href: "/admin/documents", label: "HR documents" },
      ],
    },
    {
      heading: "Company",
      items: [
        { href: "/staff/messages", label: "Messages", badge: messages },
        { href: "/admin/announcements", label: "Announcements" },
        { href: "/admin/events", label: "Company calendar" },
      ],
    },
    ...(user.role === "ADMIN"
      ? [{ heading: "Administration", items: [{ href: "/admin/settings", label: "Settings" }] }]
      : []),
  ];

  return (
    <div className="min-h-dvh">
      <AdminNav
        groups={groups}
        name={`${user.first_name} ${user.last_name}`}
        role={user.role === "ADMIN" ? "Administrator" : "Manager"}
      />
      <main className="px-4 py-5 lg:ml-64 lg:px-8 lg:py-7">
        <div className="mx-auto max-w-6xl">{children}</div>
      </main>
    </div>
  );
}
