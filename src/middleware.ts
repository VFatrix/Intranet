import { NextResponse, type NextRequest } from "next/server";
import { PATH_HEADER } from "@/lib/next-path";

/**
 * The passcode gate on the demonstration copy.
 *
 * The demonstration carries Avemel's real staff names, so that the people
 * looking at it can tell who is who. That is the whole reason it exists — and
 * the reason it cannot sit open on a public address. This asks for a shared
 * passcode before any page is served, so a link that leaks does not hand a
 * stranger the roster of a real company.
 *
 * It guards the demonstration alone. On the office server DEMO_MODE is off,
 * this returns immediately, and the only thing between anybody and the app is
 * their own sign-in.
 */

const DEMO_MODE = process.env.DEMO_MODE === "1";
const PASSCODE = process.env.DEMO_PASSCODE ?? "";

export const GATE_COOKIE = "avemel_demo_gate";

/** Paths the gate has to let through, or it could never show its own form. */
function isOpen(pathname: string): boolean {
  return (
    pathname === "/demo-gate" ||
    pathname.startsWith("/_next/") ||
    pathname.startsWith("/brand/") ||
    pathname === "/favicon.ico" ||
    pathname === "/api/health"
  );
}

export function middleware(request: NextRequest) {
  const { pathname, search } = request.nextUrl;

  // No passcode set means no gate: a demonstration nobody configured stays
  // reachable rather than becoming a locked door with no key.
  const gated = DEMO_MODE && PASSCODE && !isOpen(pathname);
  if (gated && request.cookies.get(GATE_COOKIE)?.value !== PASSCODE) {
    const gate = request.nextUrl.clone();
    gate.pathname = "/demo-gate";
    gate.search = "";
    // So somebody sent a deep link lands where they were headed.
    gate.searchParams.set("next", pathname + search);
    return NextResponse.redirect(gate);
  }

  // Pass the requested path on to the app. A server component cannot otherwise
  // tell which URL it is answering, and that is what lets a sign-in redirect
  // send somebody back to the page they actually asked for.
  const headers = new Headers(request.headers);
  headers.set(PATH_HEADER, pathname + search);
  return NextResponse.next({ request: { headers } });
}

export const config = {
  matcher: ["/((?!_next/static|_next/image).*)"],
};
