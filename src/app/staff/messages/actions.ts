"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { createGroup, deleteMessage, markRead, sendMessage, startDirect } from "@/lib/messages";

export interface SendState {
  error?: string;
  sentId?: number;
}

export async function send(_prev: SendState, formData: FormData): Promise<SendState> {
  const user = await requireUser();
  const conversationId = Number(formData.get("conversationId"));
  const body = String(formData.get("body") ?? "");

  try {
    const message = sendMessage(conversationId, user.id, body);
    return { sentId: message.id };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "That could not be sent." };
  }
}

export async function withdraw(formData: FormData) {
  const user = await requireUser();
  deleteMessage(Number(formData.get("messageId")), user.id, user.role === "ADMIN");
}

export async function openDirect(formData: FormData) {
  const user = await requireUser();
  const otherId = Number(formData.get("userId"));
  let id: number;
  try {
    id = startDirect(user.id, otherId);
  } catch {
    redirect("/staff/messages/new?error=1");
  }
  revalidatePath("/staff/messages");
  redirect(`/staff/messages/${id}`);
}

export interface GroupState {
  error?: string;
}

export async function newGroup(_prev: GroupState, formData: FormData): Promise<GroupState> {
  const user = await requireUser();
  const title = String(formData.get("title") ?? "");
  const members = formData.getAll("members").map(Number).filter(Boolean);

  let id: number;
  try {
    id = createGroup(user.id, title, members);
  } catch (err) {
    return { error: err instanceof Error ? err.message : "The group could not be created." };
  }
  revalidatePath("/staff/messages");
  redirect(`/staff/messages/${id}`);
}

export async function markConversationRead(conversationId: number) {
  const user = await requireUser();
  markRead(conversationId, user.id);
}
