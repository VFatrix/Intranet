import { DEMO_MODE } from "@/lib/demo";

/**
 * The strip that says this is not the real thing.
 *
 * A demonstration copy looks identical to the live system, which is exactly
 * the problem: somebody could load a real employee's details into it without
 * realising, on a public address, into a database that is thrown away. So it
 * says so on every page, in a colour used nowhere else in the app.
 */
export function DemoBanner() {
  if (!DEMO_MODE) return null;

  return (
    <div className="sticky top-0 z-50 bg-violet-700 px-4 py-1.5 text-center text-xs font-medium text-white">
      Demonstration only. The names are Avemel&rsquo;s; the pay, leave, attendance and loans are all invented, and
      anything you enter is wiped.
    </div>
  );
}
