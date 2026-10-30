"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { send, withdraw, type SendState } from "../actions";
import type { MessageView } from "@/lib/messages";

/**
 * The live half of a conversation.
 *
 * Opens a server-sent-events stream; whenever the server says a message has
 * arrived for this conversation, fetches everything after the last one held
 * and appends it. If the stream cannot be kept open — a proxy that buffers, a
 * phone network that drops idle connections — a slow poll takes over, so
 * messages still arrive, just less instantly.
 */
export function Thread({
  conversationId,
  currentUserId,
  isAdmin,
  isGroup,
  initial,
}: {
  conversationId: number;
  currentUserId: number;
  isAdmin: boolean;
  isGroup: boolean;
  initial: MessageView[];
}) {
  const [messages, setMessages] = useState<MessageView[]>(initial);
  const [live, setLive] = useState<"connecting" | "live" | "polling">("connecting");
  const [state, action, pending] = useActionState(send, {} as SendState);
  const bottom = useRef<HTMLDivElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const lastId = useRef(initial.length ? initial[initial.length - 1].id : 0);

  async function fetchNew() {
    try {
      const res = await fetch(`/api/messages/${conversationId}?after=${lastId.current}`, { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as { messages: MessageView[] };
      if (data.messages.length === 0) return;
      setMessages((prev) => {
        const seen = new Set(prev.map((m) => m.id));
        const fresh = data.messages.filter((m) => !seen.has(m.id));
        return fresh.length ? [...prev, ...fresh] : prev;
      });
      lastId.current = Math.max(lastId.current, ...data.messages.map((m) => m.id));
    } catch {
      /* network blip; the next event or poll will catch up */
    }
  }

  // A deletion changes an existing message rather than adding one, so on any
  // event for this conversation refresh the recent page too.
  async function refreshRecent() {
    try {
      const res = await fetch(`/api/messages/${conversationId}`, { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as { messages: MessageView[] };
      setMessages(data.messages);
      if (data.messages.length) lastId.current = data.messages[data.messages.length - 1].id;
    } catch {
      /* ignore */
    }
  }

  useEffect(() => {
    let source: EventSource | null = null;
    let poll: ReturnType<typeof setInterval> | null = null;
    let failures = 0;

    const startPolling = () => {
      if (poll) return;
      setLive("polling");
      poll = setInterval(fetchNew, 8_000);
    };

    if ("EventSource" in window) {
      source = new EventSource("/api/messages/stream");
      source.addEventListener("hello", () => {
        setLive("live");
        failures = 0;
        if (poll) {
          clearInterval(poll);
          poll = null;
        }
        // Anything that landed while the stream was down.
        void fetchNew();
      });
      source.addEventListener("message", (e) => {
        const event = JSON.parse((e as MessageEvent).data) as { conversationId: number; messageId?: number };
        if (event.conversationId !== conversationId) return;
        if (event.messageId && event.messageId <= lastId.current) void refreshRecent();
        else void fetchNew();
      });
      source.onerror = () => {
        // EventSource reconnects by itself; if it keeps failing, poll instead.
        failures += 1;
        if (failures >= 3) startPolling();
      };
    } else {
      startPolling();
    }

    return () => {
      source?.close();
      if (poll) clearInterval(poll);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversationId]);

  // After a successful send, pull the message in and clear the box.
  useEffect(() => {
    if (state.sentId) {
      void fetchNew();
      form.current?.reset();
      textarea.current?.focus();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.sentId]);

  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
  }, [messages.length]);

  return (
    <>
      <div className="flex-1 space-y-1 overflow-y-auto bg-ink-50 px-3 py-4 sm:px-4">
        {messages.length === 0 ? (
          <p className="py-10 text-center text-sm text-ink-500">No messages yet. Say hello.</p>
        ) : null}

        {messages.map((m, i) => {
          const mine = m.sender_id === currentUserId;
          const prev = messages[i - 1];
          const sameSender = prev && prev.sender_id === m.sender_id && !m.deleted_at;
          const showName = isGroup && !mine && !sameSender;

          return (
            <div key={m.id} className={`flex ${mine ? "justify-end" : "justify-start"} ${sameSender ? "" : "pt-2"}`}>
              <div className={`group max-w-[85%] sm:max-w-[70%] ${mine ? "items-end" : "items-start"} flex flex-col`}>
                {showName ? <span className="mb-0.5 px-1 text-[11px] font-semibold text-ink-500">{m.sender_name}</span> : null}

                <div
                  className={`relative rounded-2xl px-3.5 py-2 text-[15px] leading-relaxed ${
                    m.deleted_at
                      ? "bg-ink-200 italic text-ink-500"
                      : mine
                        ? "rounded-br-md bg-brand-800 text-white"
                        : "rounded-bl-md bg-white text-ink-900 shadow-sm ring-1 ring-ink-200"
                  }`}
                >
                  {m.deleted_at ? "Message deleted" : <span className="whitespace-pre-wrap break-words">{m.body}</span>}
                </div>

                <div className="mt-0.5 flex items-center gap-2 px-1">
                  <span className="text-[10px] text-ink-400">{timeOf(m.created_at)}</span>
                  {!m.deleted_at && (mine || isAdmin) ? (
                    <form action={withdraw} className="hidden group-hover:block">
                      <input type="hidden" name="messageId" value={m.id} />
                      <button type="submit" className="text-[10px] text-ink-400 hover:text-red-600 hover:underline">
                        delete
                      </button>
                    </form>
                  ) : null}
                </div>
              </div>
            </div>
          );
        })}
        <div ref={bottom} />
      </div>

      <form
        ref={form}
        action={action}
        className="border-t border-ink-200 bg-white p-3 sm:rounded-b-xl"
        onKeyDown={(e) => {
          // Enter sends; Shift+Enter makes a new line, as people expect.
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            form.current?.requestSubmit();
          }
        }}
      >
        <input type="hidden" name="conversationId" value={conversationId} />
        {state.error ? <p className="mb-2 text-xs text-red-700">{state.error}</p> : null}

        <div className="flex items-end gap-2">
          <textarea
            ref={textarea}
            name="body"
            rows={1}
            required
            maxLength={4000}
            autoFocus
            placeholder="Write a message…"
            className="field max-h-40 min-h-[44px] flex-1 resize-none !py-2.5"
            onInput={(e) => {
              const el = e.currentTarget;
              el.style.height = "auto";
              el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
            }}
          />
          <button type="submit" className="btn-primary !px-4 !py-2.5" disabled={pending}>
            {pending ? "…" : "Send"}
          </button>
        </div>

        <p className="mt-1.5 flex items-center gap-1.5 text-[10px] text-ink-400">
          <span
            className={`inline-block h-1.5 w-1.5 rounded-full ${
              live === "live" ? "bg-emerald-500" : live === "polling" ? "bg-amber-500" : "bg-ink-300"
            }`}
          />
          {live === "live" ? "Live" : live === "polling" ? "Checking every few seconds" : "Connecting…"}
          <span className="ml-auto">Enter to send · Shift+Enter for a new line</span>
        </p>
      </form>
    </>
  );
}

function timeOf(value: string): string {
  const iso = value.includes("T") ? value : value.replace(" ", "T") + "Z";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  const time = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  if (sameDay) return time;
  return `${d.getDate()} ${["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][d.getMonth()]} ${time}`;
}
