"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { acknowledgeDocument, saveDocument } from "@/lib/documents";
import type { DocumentCategory } from "@/lib/types";

export async function acknowledge(_prev: { error?: string; ok?: boolean }, formData: FormData) {
  const user = await requireUser();
  const id = Number(formData.get("id"));

  if (formData.get("confirm") !== "on") {
    return { error: "Tick the box to confirm you have read and understood the document." };
  }

  const done = acknowledgeDocument(user.id, id, String(formData.get("note") ?? ""));
  if (!done) return { error: "That document could not be acknowledged." };

  revalidatePath("/staff/documents");
  return { ok: true };
}

/** Staff may only file their own supporting paperwork, never contracts or payslips. */
export async function uploadOwnDocument(_prev: { error?: string; ok?: boolean }, formData: FormData) {
  const user = await requireUser();
  const file = formData.get("file");
  const category = String(formData.get("category") ?? "OTHER") as DocumentCategory;

  const allowed: DocumentCategory[] = ["SICK_NOTE", "LEAVE_FORM", "ID_DOCUMENT", "CERTIFICATE", "OTHER"];
  if (!allowed.includes(category)) return { error: "You cannot file that kind of document yourself." };
  if (!(file instanceof File) || file.size === 0) return { error: "Choose a file to upload." };

  let saved: Awaited<ReturnType<typeof saveDocument>>;
  try {
    saved = await saveDocument({
      userId: user.id,
      category,
      title: String(formData.get("title") ?? "") || file.name,
      file,
      uploadedBy: user.id,
      requiresAcknowledgement: false,
    });
  } catch (error) {
    console.error("Staff document upload did not complete cleanly", error);
    return { error: "The upload could not be confirmed. Please contact an administrator before retrying." };
  }

  if ("error" in saved) return { error: saved.error };

  revalidatePath("/staff/documents");
  return { ok: true };
}
