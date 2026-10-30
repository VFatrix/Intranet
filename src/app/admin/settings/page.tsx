import { requireAdmin } from "@/lib/auth";
import { leaveTypes } from "@/lib/leave";
import { officeLocations } from "@/lib/geo";
import { divisions, headcountByDivision } from "@/lib/users";
import { db } from "@/lib/db";
import { formatDate } from "@/lib/dates";
import { Alert, Card, PageHeader } from "@/components/ui";
import { SETTING_KEYS, getSetting, locationTrackingEnabled, selfRegistrationEnabled } from "@/lib/settings";
import { AccrualFromEditor, DivisionEditor, HolidayEditor, LeaveTypeEditor, LocationEditor, LocationTrackingToggle, SelfRegistrationToggle } from "./editors";
import { deleteHoliday } from "./actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Settings · Avemel" };

export default async function SettingsPage() {
  await requireAdmin();

  const types = leaveTypes(true);
  const sites = officeLocations(true);
  const divs = divisions(true);
  const trackLocation = locationTrackingEnabled();
  const canRegister = selfRegistrationEnabled();
  const counts = Object.fromEntries(headcountByDivision().map((d) => [d.id, d.headcount]));

  const holidays = db()
    .prepare(`SELECT * FROM public_holidays WHERE date >= date('now', '-1 year') ORDER BY date`)
    .all() as { id: number; date: string; name: string }[];

  const audits = db()
    .prepare(
      `SELECT a.*, u.first_name || ' ' || u.last_name AS actor
       FROM audit_log a LEFT JOIN users u ON u.id = a.actor_id
       ORDER BY a.created_at DESC LIMIT 40`,
    )
    .all() as { id: number; action: string; entity: string; entity_id: string; detail: string; created_at: string; actor: string | null }[];

  return (
    <div className="space-y-5">
      <PageHeader title="Settings" subtitle="Leave rules, clock-in sites, public holidays and the group's divisions." />

      <Card title="Registering new employees">
        <SelfRegistrationToggle enabled={canRegister} />
      </Card>

      <Card title="Clock-in location">
        <LocationTrackingToggle enabled={trackLocation} siteCount={sites.filter((s) => s.active === 1).length} />
      </Card>

      <Card title="Clock-in sites">
        <p className="mb-4 text-sm text-ink-600">
          A clock-in is matched against the nearest active site. Inside the radius it counts as on site; outside it is
          recorded and flagged for you, never refused — nobody on legitimate field work should be locked out of the
          register. The device&rsquo;s own accuracy figure is added to the radius before judging, so a weak GPS lock
          indoors is not mistaken for absence.
          {!trackLocation ? " These sites are stored but not used while location capture is off." : ""}
        </p>

        {trackLocation &&
        sites.some((s) => Math.abs(s.latitude + 29.8587) < 0.001 && Math.abs(s.longitude - 31.0218) < 0.001) ? (
          <div className="mb-4">
            <Alert tone="warn">
              One site still has the placeholder coordinates from installation. Replace them with your real premises, or
              every clock-in there will be flagged as off site.
            </Alert>
          </div>
        ) : null}

        <LocationEditor sites={sites} />
      </Card>

      <Card title="When accrual starts">
        <p className="mb-4 text-sm text-ink-600">
          Staff start dates go back years, and the accrual run would happily credit every one of those months if it
          were allowed to. It is not: it runs from go-live, and what each person had accumulated before then is
          loaded as an opening balance from payroll&rsquo;s leave report.
        </p>
        <AccrualFromEditor value={getSetting(SETTING_KEYS.accrualFrom)} />
      </Card>

      <Card title="Leave types and accrual">
        <p className="mb-4 text-sm text-ink-600">
          The accrual rate is how many days are credited for each completed month of service. Annual leave at 1.25 a
          month is 15 days a year; sick leave at 0.83 a month is 30 days over a three-year cycle. Changes apply from the
          next accrual run onwards and never rewrite history.
        </p>
        <LeaveTypeEditor types={types} />
      </Card>

      <Card title="Divisions">
        <p className="mb-4 text-sm text-ink-600">
          Avemel Group trades through more than one entity. Every employee belongs to one, which is what the directory,
          balances and reporting are grouped by.
        </p>
        <DivisionEditor divisions={divs.map((d) => ({ ...d, headcount: counts[d.id] ?? 0 }))} />
      </Card>

      <Card title="Public holidays">
        <p className="mb-4 text-sm text-ink-600">
          Public holidays are excluded from leave day counts and are not expected on the attendance register. Add the
          Easter-linked days each year — they move.
        </p>
        <HolidayEditor />

        <ul className="mt-4 divide-y divide-ink-100 rounded-lg border border-ink-200">
          {holidays.map((h) => (
            <li key={h.id} className="flex items-center justify-between gap-3 px-3.5 py-2.5">
              <span className="text-sm text-ink-800">
                <span className="font-medium">{formatDate(h.date)}</span>
                <span className="ml-2 text-ink-500">{h.name}</span>
              </span>
              <form action={deleteHoliday}>
                <input type="hidden" name="id" value={h.id} />
                <button type="submit" className="text-xs font-semibold text-red-600 hover:underline">
                  Remove
                </button>
              </form>
            </li>
          ))}
          {holidays.length === 0 ? <li className="px-3.5 py-3 text-sm text-ink-500">None set.</li> : null}
        </ul>
      </Card>

      <Card title="Audit trail" padded={false}>
        <p className="px-4 pt-4 text-sm text-ink-600">
          The last 40 actions taken in the app. Approvals, document filings and balance adjustments are all attributable
          after the fact.
        </p>
        <ul className="mt-3 divide-y divide-ink-100">
          {audits.map((a) => (
            <li key={a.id} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 px-4 py-2.5">
              <span className="text-sm text-ink-800">
                <span className="font-medium">{a.actor ?? "System"}</span>
                <span className="ml-1.5 text-ink-500">{a.action.replace(/_/g, " ").toLowerCase()}</span>
                {a.detail ? <span className="ml-1.5 text-ink-500">— {a.detail}</span> : null}
              </span>
              <span className="text-xs text-ink-400">{a.created_at}</span>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
