"use client";

import { useFormStatus } from "react-dom";
import { signInAsDemo } from "./actions";

export interface DemoAccount {
  email: string;
  name: string;
  role: string;
}

/**
 * On the demonstration copy, the accounts are on the sign-in page as buttons.
 *
 * A few worth starting from, so somebody who does not know the company can see
 * both portals without picking a name at random. Everybody else is in the name
 * box above. This exists on the demonstration copy alone: on a real install
 * the page never renders it.
 */
export function DemoAccounts({
  accounts,
  total,
  next,
}: {
  accounts: DemoAccount[];
  total: number;
  /** Where they were headed before being asked to sign in. */
  next?: string | null;
}) {
  return (
    <div className="mt-5 rounded-xl border border-violet-200 bg-violet-50 p-4">
      <p className="text-sm font-semibold text-violet-900">Sign in as one of the staff</p>
      <p className="mt-1 text-xs leading-relaxed text-violet-800">
        Pick somebody and you are straight in — no password to type. For anybody else, type their name in the box
        above; on the demonstration that signs you in as them without a password too.
      </p>

      <ul className="mt-3 space-y-2">
        {accounts.map((account) => (
          <li key={account.email}>
            <form action={signInAsDemo}>
              <input type="hidden" name="email" value={account.email} />
              <input type="hidden" name="next" value={next ?? ""} />
              <SignInAs name={account.name} role={account.role} />
            </form>
          </li>
        ))}
      </ul>

      <p className="mt-3 text-xs text-violet-800">
        All {total} staff are in the name box above, not only these {accounts.length}.
      </p>
    </div>
  );
}

function SignInAs({ name, role }: { name: string; role: string }) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      className="flex w-full items-center justify-between gap-3 rounded-lg border border-violet-200 bg-white px-3.5 py-2.5 text-left transition hover:border-violet-400 disabled:opacity-60"
    >
      <span>
        <span className="block text-sm font-semibold text-ink-900">{name}</span>
        <span className="block text-xs text-ink-500">{role}</span>
      </span>
      <span className="shrink-0 text-xs font-semibold uppercase tracking-wider text-violet-700">
        {pending ? "…" : "Sign in"}
      </span>
    </button>
  );
}
