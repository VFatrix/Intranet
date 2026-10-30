"use client";

import { useActionState, useMemo, useState } from "react";
import { newGroup, openDirect, type GroupState } from "../actions";
import { Alert, Avatar, Card } from "@/components/ui";

interface Person {
  id: number;
  first_name: string;
  last_name: string;
  job_title: string;
  department: string;
  division_name: string | null;
  division_code: string | null;
}

export function NewConversation({ people, canCreateGroups }: { people: Person[]; canCreateGroups: boolean }) {
  const [mode, setMode] = useState<"direct" | "group">("direct");
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [groupState, groupAction, pending] = useActionState(newGroup, {} as GroupState);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return people;
    return people.filter((p) =>
      `${p.first_name} ${p.last_name} ${p.job_title} ${p.department} ${p.division_name ?? ""}`
        .toLowerCase()
        .includes(q),
    );
  }, [people, query]);

  // Quick ways to fill a group: everyone in a division or a department.
  const divisions = [...new Set(people.map((p) => p.division_name).filter(Boolean))] as string[];
  const departments = [...new Set(people.map((p) => p.department).filter(Boolean))];

  function toggle(id: number) {
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function addAll(filter: (p: Person) => boolean) {
    setPicked((prev) => new Set([...prev, ...people.filter(filter).map((p) => p.id)]));
  }

  return (
    <div className="space-y-4">
      {canCreateGroups ? (
        <div className="flex gap-1.5">
          {(["direct", "group"] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setMode(m)}
              className={`rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                mode === m ? "bg-brand-800 text-white" : "bg-white text-ink-600 ring-1 ring-ink-200 hover:bg-ink-50"
              }`}
            >
              {m === "direct" ? "One person" : "A group"}
            </button>
          ))}
        </div>
      ) : null}

      {mode === "group" ? (
        <form action={groupAction}>
          <Card title="New group">
            {groupState.error ? (
              <div className="mb-3">
                <Alert tone="error">{groupState.error}</Alert>
              </div>
            ) : null}

            <label htmlFor="title" className="label">
              Group name
            </label>
            <input id="title" name="title" required maxLength={80} className="field" placeholder="e.g. Operations team" />

            <p className="label mt-4">Add everyone in…</p>
            <div className="flex flex-wrap gap-1.5">
              {divisions.map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => addAll((p) => p.division_name === d)}
                  className="chip bg-ink-100 text-ink-700 hover:bg-ink-200"
                >
                  {d}
                </button>
              ))}
              {departments.map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => addAll((p) => p.department === d)}
                  className="chip bg-ink-100 text-ink-700 hover:bg-ink-200"
                >
                  {d}
                </button>
              ))}
            </div>

            <p className="mt-4 text-sm text-ink-600">
              {picked.size === 0 ? "Nobody added yet." : `${picked.size} ${picked.size === 1 ? "person" : "people"} added.`}
            </p>
            {[...picked].map((id) => (
              <input key={id} type="hidden" name="members" value={id} />
            ))}

            <button type="submit" className="btn-primary mt-3 w-full sm:w-auto" disabled={pending || picked.size === 0}>
              {pending ? "Creating…" : "Create the group"}
            </button>
          </Card>
        </form>
      ) : null}

      <Card
        title={mode === "group" ? "Tick the people to include" : "Who do you want to message?"}
        padded={false}
      >
        <div className="border-b border-ink-100 p-3">
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            autoFocus
            className="field"
            placeholder="Search by name, job or department"
          />
        </div>

        <ul className="max-h-[60vh] divide-y divide-ink-100 overflow-y-auto">
          {matches.length === 0 ? (
            <li className="px-4 py-5 text-sm text-ink-500">Nobody matches.</li>
          ) : (
            matches.map((p) => {
              const name = `${p.first_name} ${p.last_name}`;
              const meta = [p.job_title, p.department, p.division_name].filter(Boolean).join(" · ");

              if (mode === "group") {
                return (
                  <li key={p.id}>
                    <label className="flex cursor-pointer items-center gap-3 px-4 py-2.5 hover:bg-ink-50">
                      <input
                        type="checkbox"
                        checked={picked.has(p.id)}
                        onChange={() => toggle(p.id)}
                        className="h-4 w-4 accent-brand-700"
                      />
                      <Avatar name={name} size={32} />
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-medium text-ink-900">{name}</span>
                        <span className="block truncate text-xs text-ink-500">{meta}</span>
                      </span>
                    </label>
                  </li>
                );
              }

              return (
                <li key={p.id}>
                  <form action={openDirect}>
                    <input type="hidden" name="userId" value={p.id} />
                    <button
                      type="submit"
                      className="flex w-full items-center gap-3 px-4 py-2.5 text-left transition hover:bg-ink-50"
                    >
                      <Avatar name={name} size={32} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium text-ink-900">{name}</span>
                        <span className="block truncate text-xs text-ink-500">{meta}</span>
                      </span>
                      <span className="text-ink-400">›</span>
                    </button>
                  </form>
                </li>
              );
            })
          )}
        </ul>
      </Card>
    </div>
  );
}
