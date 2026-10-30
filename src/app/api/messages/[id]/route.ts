import { NextResponse } from "next/server";
import { currentUser } from "@/lib/auth";
import { markRead, messagesAfter, messagesIn } from "@/lib/messages";

export const dynamic = "force-dynamic";

/**
 * What a live client fetches once the stream says something arrived:
 * everything after the last message it has. Also the polling fallback when a
 * stream cannot be held open.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const { id } = await params;
  const conversationId = Number(id);
  const after = Number(new URL(request.url).searchParams.get("after") ?? 0);

  // Membership is enforced inside; a non-member simply gets nothing.
  const messages = after > 0
    ? messagesAfter(conversationId, user.id, after)
    : messagesIn(conversationId, user.id);

  if (messages.length > 0) markRead(conversationId, user.id);

  return NextResponse.json({ messages }, { headers: { "Cache-Control": "no-store" } });
}
