import Link from "next/link";
import type { ReactNode } from "react";

export function PageHeader({
  title,
  subtitle,
  action,
}: {
  title: string;
  subtitle?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-xl font-bold tracking-tight text-ink-900 sm:text-2xl">{title}</h1>
        {subtitle ? <p className="mt-1 text-sm text-ink-500">{subtitle}</p> : null}
      </div>
      {action}
    </div>
  );
}

export function Card({
  title,
  action,
  children,
  className = "",
  padded = true,
}: {
  title?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  padded?: boolean;
}) {
  return (
    <section className={`card ${className}`}>
      {title ? (
        <header className="flex items-center justify-between gap-3 border-b border-ink-200 px-4 py-3">
          <h2 className="text-sm font-semibold text-ink-800">{title}</h2>
          {action}
        </header>
      ) : null}
      <div className={padded ? "p-4" : ""}>{children}</div>
    </section>
  );
}

export function StatTile({
  label,
  value,
  hint,
  tone = "default",
  href,
}: {
  label: string;
  value: ReactNode;
  hint?: string;
  tone?: "default" | "good" | "warn" | "bad" | "brand";
  href?: string;
}) {
  const tones: Record<string, string> = {
    default: "text-ink-900",
    good: "text-emerald-700",
    warn: "text-amber-700",
    bad: "text-red-700",
    brand: "text-brand-700",
  };

  const body = (
    <>
      <div className="text-xs font-medium uppercase tracking-wide text-ink-500">{label}</div>
      <div className={`mt-1.5 text-2xl font-bold tabular-nums ${tones[tone]}`}>{value}</div>
      {hint ? <div className="mt-0.5 text-xs text-ink-500">{hint}</div> : null}
    </>
  );

  const classes = "card p-4 block";
  return href ? (
    <Link href={href} className={`${classes} transition hover:border-brand-300 hover:shadow`}>
      {body}
    </Link>
  ) : (
    <div className={classes}>{body}</div>
  );
}

const BADGE_TONES: Record<string, string> = {
  PENDING: "bg-amber-100 text-amber-800",
  APPROVED: "bg-emerald-100 text-emerald-800",
  ACTIVE: "bg-emerald-100 text-emerald-800",
  DECLINED: "bg-red-100 text-red-800",
  CANCELLED: "bg-ink-200 text-ink-700",
  SETTLED: "bg-brand-100 text-brand-800",
  PRESENT: "bg-emerald-100 text-emerald-800",
  REMOTE: "bg-sky-100 text-sky-800",
  LEAVE: "bg-violet-100 text-violet-800",
  SICK: "bg-red-100 text-red-800",
  ABSENT: "bg-ink-200 text-ink-700",
  PUBLIC_HOLIDAY: "bg-ink-200 text-ink-700",
  PAID: "bg-emerald-100 text-emerald-800",
  PARTIAL: "bg-amber-100 text-amber-800",
  SCHEDULED: "bg-ink-100 text-ink-700",
  MISSED: "bg-red-100 text-red-800",
  WAIVED: "bg-ink-200 text-ink-700",
  ADMIN: "bg-brand-100 text-brand-800",
  MANAGER: "bg-sky-100 text-sky-800",
  STAFF: "bg-ink-100 text-ink-700",
};

export function Badge({ value, label }: { value: string; label?: string }) {
  const tone = BADGE_TONES[value] ?? "bg-ink-100 text-ink-700";
  return <span className={`chip ${tone}`}>{label ?? humanise(value)}</span>;
}

export function humanise(value: string): string {
  return value
    .toLowerCase()
    .split("_")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

export function EmptyState({ title, hint, action }: { title: string; hint?: string; action?: ReactNode }) {
  return (
    <div className="px-4 py-10 text-center">
      <p className="text-sm font-semibold text-ink-700">{title}</p>
      {hint ? <p className="mx-auto mt-1 max-w-md text-sm text-ink-500">{hint}</p> : null}
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}

export function Alert({ tone = "info", children }: { tone?: "info" | "success" | "warn" | "error"; children: ReactNode }) {
  const tones = {
    info: "border-sky-200 bg-sky-50 text-sky-900",
    success: "border-emerald-200 bg-emerald-50 text-emerald-900",
    warn: "border-amber-200 bg-amber-50 text-amber-900",
    error: "border-red-200 bg-red-50 text-red-900",
  };
  return <div className={`rounded-lg border px-3.5 py-3 text-sm ${tones[tone]}`}>{children}</div>;
}

export function ErrorList({ errors }: { errors: string[] }) {
  if (errors.length === 0) return null;
  return (
    <Alert tone="error">
      <ul className="list-inside list-disc space-y-1">
        {errors.map((e) => (
          <li key={e}>{e}</li>
        ))}
      </ul>
    </Alert>
  );
}

/** Initials avatar — no image hosting needed for a staff directory. */
export function Avatar({ name, size = 40 }: { name: string; size?: number }) {
  const initials = name
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join("");

  // Stable colour per person, so faces stay recognisable across screens.
  const palette = ["#0f766e", "#7c3aed", "#b45309", "#be123c", "#0369a1", "#4d7c0f", "#c2410c"];
  const hash = [...name].reduce((a, c) => a + c.charCodeAt(0), 0);

  return (
    <span
      className="inline-flex shrink-0 items-center justify-center rounded-full font-semibold text-white"
      style={{
        width: size,
        height: size,
        background: palette[hash % palette.length],
        fontSize: size * 0.38,
      }}
      aria-hidden
    >
      {initials}
    </span>
  );
}

/** Horizontal scroller so wide tables never break the page on a phone. */
export function TableScroll({ children }: { children: ReactNode }) {
  return <div className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">{children}</div>;
}

export function Th({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <th className={`whitespace-nowrap px-3 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-ink-500 ${className}`}>
      {children}
    </th>
  );
}

export function Td({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <td className={`px-3 py-2.5 align-middle text-sm text-ink-700 ${className}`}>{children}</td>;
}

export function Money({ amount }: { amount: number | null | undefined }) {
  if (amount === null || amount === undefined) return <>—</>;
  return <span className="tabular-nums">{amount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>;
}
