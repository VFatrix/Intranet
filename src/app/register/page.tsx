import Link from "next/link";
import { redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { brandFor, GROUP } from "@/lib/brand";
import { selfRegistrationEnabled } from "@/lib/settings";
import { divisions } from "@/lib/users";
import { BrandLogo, GroupLogo } from "@/components/logo";
import { Alert } from "@/components/ui";
import { RegisterForm } from "./register-form";

export const dynamic = "force-dynamic";
export const metadata = { title: "Register · Avemel Group" };

export default async function RegisterPage({
  searchParams,
}: {
  searchParams: Promise<{ company?: string }>;
}) {
  const user = await currentUser();
  if (user) redirect(user.role === "STAFF" ? "/staff" : "/admin");

  const { company } = await searchParams;
  const brand = brandFor(company);
  const divs = divisions().map((d) => ({ id: d.id, name: d.name, code: d.code }));

  if (!selfRegistrationEnabled()) {
    return (
      <Shell brand={brand}>
        <Alert tone="info">
          Registration is closed at the moment. Speak to HR and they will set your account up for you.
        </Alert>
        <p className="mt-6 text-center text-sm">
          <Link href="/login" className="font-semibold text-ink-700 underline">
            Back to sign in
          </Link>
        </p>
      </Shell>
    );
  }

  return (
    <Shell brand={brand}>
      <div className="mb-5">
        <h1 className="text-xl font-semibold text-ink-900">Register as a new employee</h1>
        <p className="mt-1.5 text-sm leading-relaxed text-ink-600">
          This is Avemel&rsquo;s take-on form. Fill it in once and HR checks it. Your account is created only when
          they approve it, and they will tell you when you can sign in. It takes about ten minutes, and you will need
          your ID, your bank details and your tax number.
        </p>
      </div>

      <RegisterForm divisions={divs} preselected={brand ? divs.find((d) => d.code === brand.code)?.id ?? null : null} />

      <p className="mt-6 text-center text-xs leading-relaxed text-ink-500">
        Already have an account?{" "}
        <Link href="/login" className="font-semibold text-ink-700 underline">
          Sign in
        </Link>
        {" · "}
        <Link href="/choose?for=register" className="font-semibold text-ink-700 underline">
          Choose a different company
        </Link>
        <br />
        Everything you send here is held by Avemel HR and used only to employ and pay you.
      </p>
    </Shell>
  );
}

function Shell({
  brand,
  children,
}: {
  brand: ReturnType<typeof brandFor>;
  children: React.ReactNode;
}) {
  return (
    <main className="flex min-h-dvh flex-col bg-white">
      <div className="h-1.5 w-full" style={{ background: brand?.colour ?? "#16181a" }} />
      <div className="mx-auto flex w-full max-w-lg flex-1 flex-col px-5 py-8">
        <div className="mb-7 text-center">
          {brand ? (
            <BrandLogo brand={brand} height={brand.code === "EAN" ? 72 : 46} className="mx-auto" />
          ) : (
            <GroupLogo height={46} className="mx-auto" />
          )}
          <p className="mt-4 text-xs font-medium uppercase tracking-[0.18em] text-ink-400">{GROUP.tagline}</p>
        </div>
        {children}
      </div>
    </main>
  );
}
