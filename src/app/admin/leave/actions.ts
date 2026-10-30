"use server";

import { revalidatePath } from "next/cache";
import { requireManager } from "@/lib/auth";
import { approveLeaveRequest, cancelLeaveRequest, declineLeaveRequest, leaveRequestById } from "@/lib/leave";

export async function decideLeave(_prev: { error?: string }, formData: FormData) {
  const manager = await requireManager();

  const id = Number(formData.get("id"));
  const decision = String(formData.get("decision") ?? "");
  const note = String(formData.get("note") ?? "").trim();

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
      cancelLeaveRequest(id, manager.id);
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
