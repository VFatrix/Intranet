"use server";

import { revalidatePath } from "next/cache";
import { requireManager } from "@/lib/auth";
import { createEvent, deleteEvent } from "@/lib/calendar";
import type { EventType } from "@/lib/types";

export interface EventState {
  errors: string[];
  ok?: boolean;
}

export async function addEvent(_prev: EventState, formData: FormData): Promise<EventState> {
  const manager = await requireManager();

  const title = String(formData.get("title") ?? "").trim();
  const eventDate = String(formData.get("eventDate") ?? "");
  const endDate = String(formData.get("endDate") ?? "");
  const eventType = String(formData.get("eventType") ?? "COMPANY_EVENT") as EventType;

  const errors: string[] = [];
  if (!title) errors.push("Give the event a title.");
  if (!eventDate) errors.push("Choose the date.");
  if (endDate && endDate < eventDate) errors.push("The end date cannot fall before the start date.");

  if (eventType === "WORKING_SATURDAY") {
    const day = new Date(eventDate).getDay();
    if (day !== 6) errors.push("A working Saturday has to fall on a Saturday.");
  }

  if (errors.length > 0) return { errors };

  createEvent(manager.id, {
    title,
    description: String(formData.get("description") ?? ""),
    event_date: eventDate,
    end_date: endDate || null,
    start_time: String(formData.get("startTime") ?? ""),
    end_time: String(formData.get("endTime") ?? ""),
    event_type: eventType,
    // A working Saturday counts towards leave and is expected on the register.
    counts_as_working_day: eventType === "WORKING_SATURDAY" ? 1 : 0,
    department: String(formData.get("department") ?? ""),
  });

  revalidatePath("/admin/events");
  revalidatePath("/admin/calendar");
  revalidatePath("/staff/calendar");
  return { errors: [], ok: true };
}

export async function removeEvent(formData: FormData) {
  const manager = await requireManager();
  deleteEvent(manager.id, Number(formData.get("id")));

  revalidatePath("/admin/events");
  revalidatePath("/admin/calendar");
  revalidatePath("/staff/calendar");
}
