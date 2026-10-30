import Link from "next/link";
import { GROUP } from "@/lib/brand";
import { GroupLogo } from "@/components/logo";

export const metadata = { title: "Registration sent · Avemel Group" };

export default function RegistrationSentPage() {
  return (
    <main className="flex min-h-dvh flex-col bg-white">
      <div className="h-1.5 w-full bg-ink-900" />
      <div className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center px-5 py-10 text-center">
        <GroupLogo height={46} className="mx-auto" />
        <p className="mt-4 text-xs font-medium uppercase tracking-[0.18em] text-ink-400">{GROUP.tagline}</p>

        <div className="card mt-8 p-6">
          <h1 className="text-lg font-semibold text-ink-900">Sent to HR</h1>
          <p className="mt-2.5 text-sm leading-relaxed text-ink-600">
            Your take-on form is with HR. They check every registration by hand, so it will not be immediate. Once
            they approve it your account is created and you can sign in with the email address and password you
            chose.
          </p>
          <p className="mt-3 text-sm leading-relaxed text-ink-600">
            Nothing more is needed from you now. If anything is missing they will come back to you.
          </p>
        </div>

        <p className="mt-6 text-sm">
          <Link href="/login" className="font-semibold text-ink-700 underline">
            Back to sign in
          </Link>
        </p>
      </div>
    </main>
  );
}
