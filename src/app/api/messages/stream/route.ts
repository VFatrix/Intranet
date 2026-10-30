import { currentUser } from "@/lib/auth";
import { subscribe, type LiveEvent } from "@/lib/live";

export const dynamic = "force-dynamic";

/**
 * A server-sent-events stream: one open connection per browser tab, down
 * which the server pushes a note whenever a message arrives for this person.
 * The browser then fetches what is new. SSE rather than websockets because it
 * is plain HTTP, survives proxies and phone networks well, and reconnects on
 * its own if the connection drops.
 */
export async function GET(request: Request) {
  const user = await currentUser();
  if (!user) return new Response("Not signed in", { status: 401 });

  const encoder = new TextEncoder();
  let unsubscribe = () => {};
  let heartbeat: ReturnType<typeof setInterval> | undefined;

  const stream = new ReadableStream({
    start(controller) {
      const send = (event: string, data: unknown) => {
        try {
          controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        } catch {
          // The client went away between the check and the write; the abort
          // handler below cleans up.
        }
      };

      send("hello", { at: new Date().toISOString() });

      unsubscribe = subscribe(user.id, (event: LiveEvent) => send(event.type, event));

      // Proxies and phones drop a silent connection; a comment line every
      // 25 seconds keeps it open and lets the browser notice a dead one.
      heartbeat = setInterval(() => {
        try {
          controller.enqueue(encoder.encode(`: ping\n\n`));
        } catch {
          /* closed */
        }
      }, 25_000);

      request.signal.addEventListener("abort", () => {
        unsubscribe();
        if (heartbeat) clearInterval(heartbeat);
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      });
    },
    cancel() {
      unsubscribe();
      if (heartbeat) clearInterval(heartbeat);
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      // Tell a reverse proxy not to buffer the stream.
      "X-Accel-Buffering": "no",
    },
  });
}
