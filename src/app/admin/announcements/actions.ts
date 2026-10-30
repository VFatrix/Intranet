"use server";

import { revalidatePath } from "next/cache";
import { requireManager } from "@/lib/auth";
import { createAnnouncement, deleteAnnouncement } from "@/lib/announcements";
import type { AnnouncementCategory } from "@/lib/types";

export interface AnnouncementState {
  errors: string[];
  ok?: boolean;
}

export async function postAnnouncement(_prev: AnnouncementState, formData: FormData): Promise<AnnouncementState> {
  const author = await requireManager();

  const title = String(formData.get("title") ?? "").trim();
  const body = String(formData.get("body") ?? "").trim();
  const category = String(formData.get("category") ?? "GENERAL") as AnnouncementCategory;

  const errors: string[] = [];
  if (!title) errors.push("Give the announcement a title.");
  if (!body) errors.push("Write the announcement.");
  if (title.length > 200) errors.push("Keep the title under 200 characters.");
  if (errors.length > 0) return { errors };

  createAnnouncement(author.id, {
    title,
    body,
    category,
    pinned: formData.get("pinned") === "on",
    expiresAt: String(formData.get("expiresAt") ?? "") || null,
  });

  revalidatePath("/admin/announcements");
  revalidatePath("/staff/announcements");
  revalidatePath("/staff");
  return { errors: [], ok: true };
}

export async function removeAnnouncement(formData: FormData) {
  const manager = await requireManager();
  deleteAnnouncement(manager.id, Number(formData.get("id")));

  revalidatePath("/admin/announcements");
  revalidatePath("/staff/announcements");
}
