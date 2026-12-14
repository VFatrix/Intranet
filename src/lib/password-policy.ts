import type { User } from "./types";

/** Returns a redirect when a temporary credential must be replaced first. */
export function passwordChangeRedirect(user: Pick<User, "must_change_password">, pathname: string | null): string | null {
  if (user.must_change_password && pathname?.split("?", 1)[0] !== "/staff/profile") {
    return "/staff/profile?password=required";
  }
  return null;
}
