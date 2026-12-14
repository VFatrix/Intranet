"use server";

import { revalidatePath } from "next/cache";
import { requireManager } from "@/lib/auth";
import { approveLeaveRequest, cancelLeaveRequest, declineLeaveRequest, leaveRequestById } from "@/lib/leave";

export async function decideLeave(_prev: { error?: string }, formData: FormData) {
  const manager = await requireManager();

  const rawId = formData.get("id");
const id =
  typeof rawId === "string" && rawId.trim() !== ""
    ? Number(rawId)
    : NaN;

const rawDecision = formData.get("decision");
const decision =
  typeof rawDecision === "string" ? rawDecision : "";

const note = String(formData.get("note") ?? "").trim();

if (!Number.isSafeInteger(id) || id <= 0) {
  return { error: "Invalid leave request." };
}

if (
  decision !== "approve" &&
  decision !== "decline" &&
  decision !== "cancel"
) {
  return { error: "Unknown decision." };
}

  const request = leaveRequestById(id);
  if (!request) return { error: "That request no longer exists." };

  // Nobody signs off their own leave, whatever their role.
  if (request.user_id === manager.id) {
    return { error: "You cannot approve your own leave. Ask another manager to decide it." };
  }

  try {
    if (decision === "approve") {
      approveLeaveRequest(id, manager.id, note);
    } else if (decision === "decline") {
      if (!note) return { error: "Give a reason when declining, so the employee knows why." };
      declineLeaveRequest(id, manager.id, note);
    } else if (decision === "cancel") {
      cancelLeaveRequest(id, manager.id, "manager");
    } else {
      return { error: "Unknown decision." };
    }
  } catch (err) {
    return { error: err instanceof Error ? err.message : "That could not be saved." };
  }

  revalidatePath("/admin/leave");
  revalidatePath(`/admin/leave/${id}`);
  revalidatePath("/admin");
  revalidatePath("/admin/calendar");
  return {};
}
