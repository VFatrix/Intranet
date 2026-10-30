import { GroupLogo } from "@/components/logo";
import { safeNext } from "@/lib/next-path";
import { GateForm } from "./gate-form";

export const dynamic = "force-dynamic";
export const metadata = { title: "Avemel demonstration" };

export default async function DemoGatePage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const { next } = await searchParams;

  return (
    <main className="flex min-h-dvh flex-col bg-white">
      <div className="h-1.5 w-full bg-violet-700" />
      <div className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center px-5 py-10">
        <div className="text-center">
          <GroupLogo height={52} className="mx-auto" />
          <h1 className="mt-7 text-lg font-semibold text-ink-900">Avemel intranet — demonstration</h1>
          <p className="mt-2.5 text-sm leading-relaxed text-ink-600">
            This is a demonstration copy of Avemel&rsquo;s staff intranet. It carries the real staff list so that
            people who know the company can tell who is who, which is why it is not open to everyone. Enter the
            passcode you were given.
          </p>
        </div>

        <div className="card mt-7 p-5">
          <GateForm next={safeNext(next) ?? "/"} />
        </div>

        <p className="mt-6 text-center text-xs leading-relaxed text-ink-500">
          Everything in here other than the names is invented — the pay, the leave, the attendance and the loans.
          Anything you enter is wiped.
        </p>
      </div>
    </main>
  );
}
