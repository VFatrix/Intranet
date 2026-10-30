import Link from "next/link";
import { redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { brandFor, GROUP } from "@/lib/brand";
import { selfRegistrationEnabled } from "@/lib/settings";
import { DEMO_MODE } from "@/lib/demo";
import { NEXT_PARAM, safeNext } from "@/lib/next-path";
import { demoAccounts } from "@/lib/demo-seed";
import { signInRoster } from "@/lib/users";
import { BrandLogo, GroupLogo } from "@/components/logo";
import { LoginForm } from "./login-form";
import { DemoAccounts } from "./demo-accounts";

export const metadata = { title: "Sign in · Avemel Group" };

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ company?: string; next?: string }>;
}) {
  const params = await searchParams;
  // Somebody already signed in who lands here still gets taken where they were
  // headed, rather than bounced to a dashboard they did not ask for.
  const next = safeNext(params[NEXT_PARAM]);

  const user = await currentUser();
  if (user) redirect(next ?? (user.role === "STAFF" ? "/staff" : "/admin"));

  const { company } = params;
  const brand = brandFor(company);
  // Once a company is chosen the list is that company's staff alone. On the
  // demonstration everybody is listed either way, because arriving without
  // choosing a company should still let somebody find their own name rather
  // than face a password box they have nothing to type into.
  const roster = brand ? signInRoster(brand.code) : DEMO_MODE ? signInRoster() : [];
  const canRegister = selfRegistrationEnabled();

  return (
    <main className="flex min-h-dvh flex-col bg-white">
      {/* The chosen company's colour across the top — the only branding that
          changes, so the page still reads as one group. */}
      <div className="h-1.5 w-full" style={{ background: brand?.colour ?? "#16181a" }} />

      <div className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center px-5 py-10">
        <div className="mb-8 text-center">
          {brand ? (
            <BrandLogo brand={brand} height={brand.code === "EAN" ? 84 : 52} className="mx-auto" />
          ) : (
            <GroupLogo height={52} className="mx-auto" />
          )}
          <p className="mt-5 text-xs font-medium uppercase tracking-[0.18em] text-ink-400">
            {GROUP.tagline}
          </p>
        </div>

        <div className="card p-5">
          {next ? (
            <p className="mb-4 rounded-lg bg-ink-100 px-3.5 py-3 text-xs leading-relaxed text-ink-600">
              Sign in and we will take you straight there.
            </p>
          ) : null}
          <LoginForm company={brand?.code ?? ""} roster={roster} demo={DEMO_MODE} next={next} />
        </div>

        {DEMO_MODE ? <DemoAccounts accounts={demoAccounts()} total={roster.length} next={next} /> : null}

        {canRegister ? (
          <div className="mt-5 rounded-xl border border-dashed border-ink-300 bg-ink-50 p-4 text-center">
            <p className="text-sm font-semibold text-ink-800">New to Avemel?</p>
            <p className="mt-1 text-xs leading-relaxed text-ink-600">
              Fill in your take-on form and HR will approve your account.
            </p>
            <Link
              href={brand ? `/register?company=${brand.code}` : "/register"}
              className="btn-secondary mt-3 w-full justify-center"
            >
              Register
            </Link>
          </div>
        ) : null}

        <p className="mt-6 text-center text-xs leading-relaxed text-ink-500">
          {brand ? (
            <>
              Not {brand.name}?{" "}
              <Link href="/choose" className="font-semibold text-ink-700 underline">
                Choose a different company
              </Link>
              <br />
            </>
          ) : null}
          Trouble signing in? Speak to HR.
          <br />
          Your activity in this app is logged.
        </p>
      </div>
    </main>
  );
}
