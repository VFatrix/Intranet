import Link from "next/link";
import { redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { BRANDS, GROUP } from "@/lib/brand";
import { selfRegistrationEnabled } from "@/lib/settings";
import { GroupLogo } from "@/components/logo";

export const dynamic = "force-dynamic";
export const metadata = { title: "Avemel Group" };

/**
 * The way in: the group, and the two things anybody arriving can do. Which
 * company they work for is asked next, once they have said whether they are
 * signing in or registering — one question at a time, and the company then
 * brands the page they land on.
 */
export default async function Landing() {
  const user = await currentUser();
  if (user) redirect(user.role === "STAFF" ? "/staff" : "/admin");

  const canRegister = selfRegistrationEnabled();

  return (
    <main className="flex min-h-dvh flex-col bg-white">
      <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-5 py-12">
        <header className="text-center">
          <GroupLogo height={72} className="mx-auto" />
          <h1 className="mt-8 text-2xl font-semibold tracking-tight text-ink-900">
            Welcome to Avemel Group
          </h1>
          <p className="mt-2.5 text-sm leading-relaxed text-ink-600">
            {GROUP.tagline}. Clock in, apply for leave, see your payslips and keep your details up to date.
          </p>
        </header>

        <div className="mt-10 space-y-3">
          <Link href="/choose" className="btn-primary w-full justify-center !py-3.5 text-base">
            Sign in
          </Link>

          {canRegister ? (
            <Link href="/choose?for=register" className="btn-secondary w-full justify-center !py-3.5 text-base">
              Register
            </Link>
          ) : null}
        </div>

        {canRegister ? (
          <p className="mt-5 text-center text-sm leading-relaxed text-ink-500">
            New to Avemel? Register once, and HR will approve your account.
          </p>
        ) : null}
      </div>

      <footer className="border-t border-ink-100 px-5 py-6 text-center">
        <p className="text-xs text-ink-400">
          {GROUP.name} · {BRANDS.map((b) => b.name).join(" · ")}
        </p>
        <p className="mt-1 text-xs text-ink-400">
          Trouble signing in? Speak to HR. Your activity in this app is logged.
        </p>
      </footer>
    </main>
  );
}
