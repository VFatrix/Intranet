import { secureCookies } from "./lib/cookie-security";

export function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    try {
      secureCookies();
    } catch (error) {
      // Next catches instrumentation errors and can leave its listener running.
      console.error(error);
      process.exit(1);
    }
  }
}
