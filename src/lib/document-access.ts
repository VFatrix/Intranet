import type { StaffDocument, User } from "./types";
import { canViewConfidentialEmployeeData } from "./permissions";

export type DocumentAccess =
  | "unauthenticated"
  | "forbidden"
  | "allowed";

/** Central policy used by sensitive document endpoints. */
export function documentAccess(
  viewer: Pick<User, "id" | "role"> | null,
  document: Pick<StaffDocument, "user_id" | "staff_visible"> | null,
): DocumentAccess {
  if (!viewer) return "unauthenticated";

  if (!document) return "forbidden";

  if (canViewConfidentialEmployeeData(viewer.role)) {
    return "allowed";
  }

  return document.user_id === viewer.id &&
    document.staff_visible === 1
    ? "allowed"
    : "forbidden";
}