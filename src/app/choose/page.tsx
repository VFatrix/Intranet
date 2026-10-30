import Link from "next/link";
import { redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { BRANDS, GROUP } from "@/lib/brand";
import { selfRegistrationEnabled } from "@/lib/settings";
import { BrandLogo, GroupLogo } from "@/components/logo";

export const dynamic = "force-dynamic";
export const metadata = { title: "Choose your company · Avemel Group" };

/**
 * The second step in: which of the group's companies they work for. The
 * answer brands the page they land on and tells the back office which
 * division to open on, so it is asked once and remembered.
 */
export default async function ChoosePage({
  searchParams,
}: {
  searchParams: Promise<{ for?: string }>;
}) {
  const user = await currentUser();
  if (user) redirect(user.role === "STAFF" ? "/staff" : "/admin");

  const { for: intent } = await searchParams;
  // Registering is only offered while HR has the Register button switched on.
  const registering = intent === "register" && selfRegistrationEnabled();
  const destination = registering ? "/register" : "/login";

  return (
    <main className="flex min-h-dvh flex-col bg-white">
      <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col justify-center px-5 py-12">
        <header className="text-center">
          <GroupLogo height={48} className="mx-auto" />
          <h1 className="mt-7 text-xl font-semibold text-ink-900">
            {registering ? "Which company are you joining?" : "Which company do you work for?"}
          </h1>
          <p className="mt-2 text-sm text-ink-600">
            {registering
              ? "Pick the one you were hired by. HR confirms it when they check your form."
              : "Pick yours to sign in."}
          </p>
        </header>

        <div className="mt-9 grid gap-4 sm:grid-cols-2">
          {BRANDS.map((brand) => (
            <Link
              key={brand.code}
              href={`${destination}?company=${brand.code}`}
              className="group relative flex flex-col items-center justify-center overflow-hidden rounded-2xl border border-ink-200 bg-white px-6 py-10 text-center transition hover:-translate-y-0.5 hover:border-ink-300 hover:shadow-lg"
            >
              {/* The company's own colour, as the one piece of identity on an
                  otherwise neutral card. */}
              <span
                className="absolute inset-x-0 top-0 h-1.5 transition-all group-hover:h-2"
                style={{ background: brand.colour }}
              />

              <BrandLogo brand={brand} height={brand.code === "EAN" ? 92 : 56} />

              <span className="mt-6 text-sm font-semibold text-ink-800">{brand.name}</span>
              {brand.tagline ? <span className="mt-0.5 text-xs text-ink-500">{brand.tagline}</span> : null}

              <span
                className="mt-4 text-xs font-semibold uppercase tracking-wider transition group-hover:underline"
                style={{ color: brand.colourDark }}
              >
                {registering ? "Register →" : "Sign in →"}
              </span>
            </Link>
          ))}
        </div>

        <p className="mt-8 text-center text-sm text-ink-500">
          {registering ? (
            <>
              Already have an account?{" "}
              <Link href="/choose" className="font-semibold text-ink-700 underline">
                Sign in instead
              </Link>
            </>
          ) : (
            <>
              Not sure? Pick either — you will still see your own records.{" "}
              <Link href="/login" className="font-semibold text-ink-700 underline">
                Sign in without choosing
              </Link>
            </>
          )}
        </p>

        <p className="mt-6 text-center text-sm">
          <Link href="/" className="text-ink-500 hover:underline">
            ← Back
          </Link>
        </p>
      </div>

      <footer className="border-t border-ink-100 px-5 py-6 text-center">
        <p className="text-xs text-ink-400">
          {GROUP.name} · {BRANDS.map((b) => b.name).join(" · ")}
        </p>
      </footer>
    </main>
  );
}
