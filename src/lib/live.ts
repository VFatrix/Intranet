import { EventEmitter } from "node:events";

/**
 * Live delivery for messaging.
 *
 * The app runs as a single Node process on one server, so an in-process
 * emitter is all it takes: a new message emits on the recipient's channel,
 * and their open stream pushes it down the wire. No broker, nothing extra to
 * run. If the app were ever split across several servers this is the one
 * piece that would need replacing, with something like Redis pub/sub.
 *
 * Cached on globalThis because Next.js re-evaluates modules in development;
 * without that, a listener registered by one copy would never hear an event
 * emitted by another.
 */

export interface LiveEvent {
  type: "message" | "read";
  conversationId: number;
  messageId?: number;
}

function bus(): EventEmitter {
  const cache = globalThis as { __avemelLive?: EventEmitter };
  if (!cache.__avemelLive) {
    const emitter = new EventEmitter();
    // One listener per open browser tab; a busy office can have many.
    emitter.setMaxListeners(1000);
    cache.__avemelLive = emitter;
  }
  return cache.__avemelLive;
}

function channel(userId: number): string {
  return `user:${userId}`;
}

/** Tell one person something happened. */
export function notify(userId: number, event: LiveEvent): void {
  bus().emit(channel(userId), event);
}

/** Tell several people at once. */
export function notifyAll(userIds: number[], event: LiveEvent): void {
  for (const id of new Set(userIds)) notify(id, event);
}

/** Listen for one person's events; returns the function that stops listening. */
export function subscribe(userId: number, listener: (event: LiveEvent) => void): () => void {
  const name = channel(userId);
  bus().on(name, listener);
  return () => bus().off(name, listener);
}
