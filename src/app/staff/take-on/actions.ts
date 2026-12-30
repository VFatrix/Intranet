"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { saveTakeOn, TAKE_ON_FIELDS, type SaveResult } from "@/lib/take-on";
import { saveDocument } from "@/lib/documents";

export async function submitTakeOn(_prev: SaveResult, formData: FormData): Promise<SaveResult> {
  const user = await requireUser();

  const values: Record<string, string> = {};
  for (const field of TAKE_ON_FIELDS) values[field] = String(formData.get(field) ?? "");

  const submit = formData.get("intent") === "submit";
  const result = saveTakeOn(user.id, values, submit, formData.get("declaration") === "on");

  if (result.errors.length > 0) return result;

  // Attach an ID copy, licence or signed paper form if one was chosen.
  const attachmentWarnings: string[] = [];
  for (const [field, category, title] of [
    ["id_copy", "ID_DOCUMENT", "Copy of identity document"],
    ["licence_copy", "CERTIFICATE", "Copy of driving licence"],
    ["signed_form", "TAKE_ON_FORM", "Signed take-on form"],
  ] as const) {
    const file = formData.get(field);
    if (file instanceof File && file.size > 0) {
      try {
        const saved = await saveDocument({
          userId: user.id,
          category,
          title,
          file,
          uploadedBy: user.id,
          requiresAcknowledgement: false,
        });
        if ("error" in saved) attachmentWarnings.push(`${title}: ${saved.error}`);
      } catch {
        attachmentWarnings.push(`${title}: the upload could not be confirmed.`);
      }
    }
  }

  revalidatePath("/staff/take-on");
  revalidatePath("/staff");
  revalidatePath("/admin/take-on");
  return attachmentWarnings.length ? { ...result, attachmentWarnings } : result;
}
