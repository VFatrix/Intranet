"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { Avatar } from "./ui";
import { GroupLogo } from "./logo";
import { IconLogout, IconMenu, IconX } from "./icons";

export interface NavItem {
  href: string;
  label: string;
  short?: string;
  badge?: number;
}

/**
 * Staff shell: a bottom tab bar on a phone (thumb-reachable, the primary way
 * staff will use this), a top bar on a wider screen.
 */
export function StaffNav({
  items,
  name,
  role,
  icons,
}: {
  items: NavItem[];
  name: string;
  role: string;
  icons: React.ReactNode[];
}) {
  const pathname = usePathname();
  // Home is the root of every staff page, so it matches exactly or not at all;
  // otherwise it would light up alongside whichever section is actually open.
  const isActive = (href: string) =>
    href === "/staff" ? pathname === "/staff" : pathname === href || pathname.startsWith(href + "/");

  return (
    <>
      <header className="sticky top-0 z-30 border-b border-ink-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-3">
          <Link href="/staff" className="flex items-center">
            <GroupLogo height={26} />
          </Link>

          <nav className="hidden items-center gap-1 sm:flex">
            <Link
              href="/staff/calendar"
              className={`rounded-lg px-3 py-2 text-sm font-medium transition ${
                isActive("/staff/calendar") ? "bg-brand-100 text-brand-900" : "text-ink-600 hover:bg-ink-100"
              }`}
            >
              Calendar
            </Link>
            {items.map((item, i) => (
              <Link
                key={item.href}
                href={item.href}
                className={`relative rounded-lg px-3 py-2 text-sm font-medium transition ${
                  isActive(item.href) ? "bg-brand-50 text-brand-800" : "text-ink-600 hover:bg-ink-100"
                }`}
              >
                {item.label}
                {item.badge ? <Dot count={item.badge} /> : null}
                <span className="hidden">{icons[i]}</span>
              </Link>
            ))}
          </nav>

          <div className="flex items-center gap-2">
            <Link href="/staff/profile" className="flex items-center gap-2">
              <span className="hidden text-right sm:block">
                <span className="block text-sm font-semibold leading-tight text-ink-800">{name}</span>
                <span className="block text-xs leading-tight text-ink-500">{role}</span>
              </span>
              <Avatar name={name} size={34} />
            </Link>
            <form action="/api/sign-out" method="post">
              <button type="submit" className="rounded-lg p-2 text-ink-500 hover:bg-ink-100" title="Sign out">
                <IconLogout />
              </button>
            </form>
          </div>
        </div>
      </header>

      <nav className="fixed inset-x-0 bottom-0 z-30 border-t border-ink-200 bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur sm:hidden">
        <div className="grid grid-cols-5">
          {items.slice(0, 5).map((item, i) => (
            <Link
              key={item.href}
              href={item.href}
              className={`relative flex flex-col items-center gap-0.5 py-2 text-[10px] font-medium transition ${
                isActive(item.href) ? "text-brand-700" : "text-ink-500"
              }`}
            >
              <span className="relative">
                {icons[i]}
                {item.badge ? (
                  <span className="absolute -right-2 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-600 px-1 text-[9px] font-bold text-white">
                    {item.badge > 9 ? "9+" : item.badge}
                  </span>
                ) : null}
              </span>
              {item.short ?? item.label}
            </Link>
          ))}
        </div>
      </nav>
    </>
  );
}

function Dot({ count }: { count: number }) {
  return (
    <span className="ml-1.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-bold text-white">
      {count > 99 ? "99+" : count}
    </span>
  );
}

/**
 * Back-office shell: a persistent sidebar on desktop, a slide-over on mobile.
 * Management screens are dense, so they get a wider frame than the staff app.
 */
export function AdminNav({
  groups,
  name,
  role,
}: {
  groups: { heading: string; items: NavItem[] }[];
  name: string;
  role: string;
}) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const isActive = (href: string) =>
    href === "/admin" ? pathname === "/admin" : pathname === href || pathname.startsWith(href + "/");

  const list = (
    <nav className="space-y-6">
      {groups.map((group) => (
        <div key={group.heading}>
          <p className="mb-1.5 px-3 text-[11px] font-semibold uppercase tracking-wider text-ink-400">
            {group.heading}
          </p>
          <div className="space-y-0.5">
            {group.items.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setOpen(false)}
                className={`flex items-center justify-between rounded-lg px-3 py-2 text-sm font-medium transition ${
                  isActive(item.href)
                    ? "bg-brand-700 text-white"
                    : "text-ink-600 hover:bg-ink-100 hover:text-ink-900"
                }`}
              >
                {item.label}
                {item.badge ? (
                  <span
                    className={`inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-[11px] font-bold ${
                      isActive(item.href) ? "bg-white/20 text-white" : "bg-red-600 text-white"
                    }`}
                  >
                    {item.badge}
                  </span>
                ) : null}
              </Link>
            ))}
          </div>
        </div>
      ))}
    </nav>
  );

  return (
    <>
      <header className="sticky top-0 z-30 flex items-center justify-between gap-3 border-b border-ink-200 bg-white px-4 py-3 lg:hidden">
        <button onClick={() => setOpen(true)} className="rounded-lg p-2 text-ink-600 hover:bg-ink-100" aria-label="Open menu">
          <IconMenu />
        </button>
        <Link href="/admin" className="flex items-center gap-2.5">
          <GroupLogo height={22} />
          <span className="text-sm font-semibold text-ink-500">Back office</span>
        </Link>
        <Avatar name={name} size={30} />
      </header>

      {open ? (
        <div className="fixed inset-0 z-40 lg:hidden">
          <button className="absolute inset-0 bg-ink-900/50" onClick={() => setOpen(false)} aria-label="Close menu" />
          <div className="absolute inset-y-0 left-0 w-72 overflow-y-auto bg-white p-4">
            <div className="mb-5 flex items-center justify-between">
              <span className="text-sm font-bold text-ink-900">Back office</span>
              <button onClick={() => setOpen(false)} className="rounded-lg p-1.5 text-ink-500 hover:bg-ink-100" aria-label="Close">
                <IconX />
              </button>
            </div>
            {list}
          </div>
        </div>
      ) : null}

      <aside className="fixed inset-y-0 left-0 hidden w-64 flex-col border-r border-ink-200 bg-white lg:flex">
        <div className="border-b border-ink-200 px-4 py-4">
          <Link href="/admin" className="block">
            <GroupLogo height={28} />
            <span className="mt-1.5 block text-xs font-medium uppercase tracking-wider text-ink-400">
              Back office
            </span>
          </Link>
        </div>

        <div className="flex-1 overflow-y-auto p-3">{list}</div>

        <div className="border-t border-ink-200 p-3">
          <div className="mb-2 flex items-center gap-2.5 px-1">
            <Avatar name={name} size={34} />
            <span className="min-w-0">
              <span className="block truncate text-sm font-semibold leading-tight text-ink-800">{name}</span>
              <span className="block text-xs leading-tight text-ink-500">{role}</span>
            </span>
          </div>
          <div className="flex gap-2">
            <Link href="/staff" className="btn-secondary flex-1 !py-2 !text-xs">
              My portal
            </Link>
            <form action="/api/sign-out" method="post">
              <button type="submit" className="btn-secondary !px-2.5 !py-2" title="Sign out">
                <IconLogout className="h-4 w-4" />
              </button>
            </form>
          </div>
        </div>
      </aside>
    </>
  );
}
