"use client";

import { useActionState, useMemo, useState } from "react";
import { useFormStatus } from "react-dom";
import { signIn, signInAsDemo } from "./actions";
import { Alert } from "@/components/ui";

export interface RosterEntry {
  employee_number: string;
  first_name: string;
  last_name: string;
}

function SubmitButton({ label }: { label: string }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className="btn-primary w-full !py-3" disabled={pending}>
      {pending ? "Signing in…" : label}
    </button>
  );
}

/**
 * Signing in means finding your own name. Nobody is asked for an email address
 * or an employee number: a driver knows neither by heart, and both are things
 * the company assigns rather than things a person remembers. They are on the
 * employee's own profile, which is where they belong.
 *
 * The email and password box exists for one case only — a database with nobody
 * in it yet, where there is no name to pick and somebody has to get in to add
 * the first people. As soon as there is a roster, this page offers names.
 */
export function LoginForm({
  company,
  roster,
  demo = false,
  next,
}: {
  company?: string;
  roster: RosterEntry[];
  /** On the demonstration copy nobody has a password worth typing. */
  demo?: boolean;
  /** Where they were headed before being asked to sign in. */
  next?: string | null;
}) {
  const [state, action] = useActionState(signIn, {} as { error?: string });
  const [chosen, setChosen] = useState<RosterEntry | null>(null);
  const [manual, setManual] = useState(roster.length === 0);

  if (manual) {
    return (
      <form action={action} className="space-y-4">
        <input type="hidden" name="company" value={company ?? ""} />
        <input type="hidden" name="next" value={next ?? ""} />
        {state?.error ? <Alert tone="error">{state.error}</Alert> : null}

        <div>
         <label htmlFor="email" className="label">
          Email, employee number or SA ID number
        </label>
          <input
            id="email"
            name="email"
            type="text"
           inputMode="text"
            autoComplete="username"
            autoCapitalize="none"
            required
            className="field"
          placeholder={
          demo
            ? "AVE001"
            : "Email, employee number or 13-digit ID"
        }
          />
        </div>

        <div>
          <label htmlFor="password" className="label">
            Password
          </label>
          <input id="password" name="password" type="password" autoComplete="current-password" required className="field" />
          {demo ? (
            <p className="mt-1 text-xs text-ink-500">
              On the demonstration it is <strong>avemel2026</strong> for everybody. Easier still: find your name
              below.
            </p>
          ) : null}
        </div>

        <SubmitButton label="Sign in" />

        {roster.length > 0 ? (
          <button
            type="button"
            onClick={() => setManual(false)}
            className="w-full text-center text-sm font-medium text-ink-600 hover:underline"
          >
            Find my name instead
          </button>
        ) : null}
      </form>
    );
  }

  if (chosen) {
    // On the demonstration there is no identity number to ask for — the roster
    // it is built from carries none — so picking your name is the whole thing.
    if (demo) {
      return (
        <form action={signInAsDemo} className="space-y-4">
          <input type="hidden" name="email" value={chosen.employee_number} />

          <div className="rounded-lg bg-ink-100 px-3.5 py-3">
            <p className="text-xs font-medium uppercase tracking-wide text-ink-500">Signing in as</p>
            <p className="mt-0.5 text-base font-semibold text-ink-900">
              {chosen.first_name} {chosen.last_name}
            </p>
            <button
              type="button"
              onClick={() => setChosen(null)}
              className="mt-1 text-xs font-medium text-ink-600 hover:underline"
            >
              Not you? Choose again
            </button>
          </div>

          <p className="text-sm text-ink-600">
            No password needed on the demonstration.
          </p>

          <SubmitButton label="Sign in" />
        </form>
      );
    }

    return (
      <form action={action} className="space-y-4">
        <input type="hidden" name="company" value={company ?? ""} />
        <input type="hidden" name="next" value={next ?? ""} />
        <input type="hidden" name="email" value={chosen.employee_number} />
        {state?.error ? <Alert tone="error">{state.error}</Alert> : null}

        <div className="rounded-lg bg-ink-100 px-3.5 py-3">
          <p className="text-xs font-medium uppercase tracking-wide text-ink-500">Signing in as</p>
          <p className="mt-0.5 text-base font-semibold text-ink-900">
            {chosen.first_name} {chosen.last_name}
          </p>
          <button
            type="button"
            onClick={() => setChosen(null)}
            className="mt-1 text-xs font-medium text-ink-600 hover:underline"
          >
            Not you? Choose again
          </button>
        </div>

        <div>
  <label htmlFor="password" className="label">
    Password
  </label>

  <input
    id="password"
    name="password"
    type="password"
    autoComplete="current-password"
    autoFocus
    required
    className="field"
    placeholder="Enter your password"
  />

  <p className="mt-1 text-xs text-ink-500">
    Enter the temporary password provided by HR,
    or your current password if you have changed it.
  </p>
</div>

        <SubmitButton label="Sign in" />
      </form>
    );
  }

 return (
  <div className="space-y-4">
    {state?.error ? <Alert tone="error">{state.error}</Alert> : null}

    <NameTypeahead
      roster={roster}
      onChoose={(entry) => setChosen(entry)}
    />

    <p className="text-center text-xs leading-relaxed text-ink-500">
      Cannot find your name? You may have the wrong company,
      or HR has not added you yet.
    </p>

    <div className="border-t border-ink-200 pt-4">
      <button
        type="button"
        onClick={() => setManual(true)}
        className="w-full text-center text-sm font-medium text-ink-700 hover:underline"
      >
        Sign in with email, employee number or ID
      </button>
    </div>
  </div>
);
}

/**
 * A combobox: nothing is listed until somebody types, and then only the names
 * that match. The whole roster is never on screen at once.
 */
function NameTypeahead({
  roster,
  onChoose,
}: {
  roster: RosterEntry[];
  onChoose: (entry: RosterEntry) => void;
}) {
  const [query, setQuery] = useState("");
  const [highlight, setHighlight] = useState(0);
  const [open, setOpen] = useState(false);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (q.length < 2) return [];
    return roster
      .filter((r) => `${r.first_name} ${r.last_name}`.toLowerCase().includes(q))
      .slice(0, 8);
  }, [roster, query]);

  const showList = open && query.trim().length >= 2;

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (!showList || matches.length === 0) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlight((h) => Math.min(h + 1, matches.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlight((h) => Math.max(h - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      onChoose(matches[highlight]);
    } else if (e.key === "Escape") {
      setOpen(false);
    }
  }

  return (
    <div className="relative">
      <label htmlFor="name" className="label">
        Your name
      </label>
      <input
        id="name"
        type="text"
        role="combobox"
        aria-expanded={showList}
        aria-controls="name-options"
        aria-autocomplete="list"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setHighlight(0);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 120)}
        onKeyDown={onKeyDown}
        autoFocus
        autoComplete="off"
        autoCapitalize="words"
        className="field"
        placeholder="Start typing your name…"
      />
      <p className="mt-1 text-xs text-ink-500">Type a few letters and choose yourself from the list.</p>

      {showList ? (
        <ul
          id="name-options"
          role="listbox"
          className="absolute inset-x-0 z-20 mt-1 max-h-64 overflow-y-auto rounded-lg border border-ink-200 bg-white shadow-lg"
        >
          {matches.length === 0 ? (
            <li className="px-3.5 py-3 text-sm text-ink-500">
              Nobody by that name. Check the spelling, or ask HR if you are not on the list yet.
            </li>
          ) : (
            matches.map((r, i) => (
              <li key={r.employee_number} role="option" aria-selected={i === highlight}>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseEnter={() => setHighlight(i)}
                  onClick={() => onChoose(r)}
                  className={`flex w-full items-center justify-between px-3.5 py-2.5 text-left text-sm font-medium transition ${
                    i === highlight ? "bg-ink-100 text-ink-900" : "text-ink-800 hover:bg-ink-50"
                  }`}
                >
                  {r.first_name} {r.last_name}
                  <span className="text-ink-400">›</span>
                </button>
              </li>
            ))
          )}
        </ul>
      ) : null}
    </div>
  );
}
