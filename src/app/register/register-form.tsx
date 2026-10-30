"use client";

import { useActionState, useState } from "react";
import { useFormStatus } from "react-dom";
import { register } from "./actions";
import { Alert, ErrorList } from "@/components/ui";
import type { RegistrationResult } from "@/lib/registrations";

export interface DivisionChoice {
  id: number;
  name: string;
  code: string;
}

function SubmitButton() {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className="btn-primary w-full justify-center !py-3" disabled={pending}>
      {pending ? "Sending…" : "Send to HR"}
    </button>
  );
}

/**
 * The take-on form as a new starter meets it: the same questions HR asks
 * everybody, asked before there is an account to hang them on.
 *
 * It asks for nothing that decides employment. No employee number, no job
 * grade, no salary, no start date they can set for themselves — those are the
 * administrator's to fill in when they approve it.
 */
export function RegisterForm({
  divisions,
  preselected,
}: {
  divisions: DivisionChoice[];
  preselected?: number | null;
}) {
  const [state, action] = useActionState(register, { errors: [] } as RegistrationResult);
  const [idType, setIdType] = useState("SA_ID");
  const [hasLicence, setHasLicence] = useState(false);

  return (
    <form action={action} className="space-y-5">
      <ErrorList errors={state.errors} />

      <Section title="1. Who you are" note="Exactly as your identity document has it.">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="First name" name="first_name" required />
          <Field label="Surname" name="last_name" required />
        </div>
        <Field label="Full names as they appear on your ID" name="full_names" required />
        <Field label="Name you go by" name="preferred_name" />

        <div>
          <label htmlFor="id_type" className="label">What identity document do you have?</label>
          <select
            id="id_type"
            name="id_type"
            className="field"
            value={idType}
            onChange={(e) => setIdType(e.target.value)}
          >
            <option value="SA_ID">South African ID</option>
            <option value="PASSPORT">Passport</option>
            <option value="ASYLUM">Asylum or refugee permit</option>
            <option value="OTHER">Something else</option>
          </select>
        </div>

        <Field
          label={idType === "SA_ID" ? "ID number" : "Document number"}
          name="id_number"
          required
          inputMode="numeric"
          hint={idType === "SA_ID" ? "Thirteen digits." : undefined}
        />
        {idType !== "SA_ID" ? <Field label="Country of issue" name="passport_country" /> : null}

        <Field label="Date of birth" name="date_of_birth" type="date" required />

        <div>
          <label htmlFor="gender" className="label">Gender</label>
          <select id="gender" name="gender" className="field" defaultValue="">
            <option value="">Prefer not to say</option>
            <option value="Female">Female</option>
            <option value="Male">Male</option>
            <option value="Other">Other</option>
          </select>
        </div>

        <Field label="Nationality" name="nationality" placeholder="South African" />

        <div>
          <label htmlFor="marital_status" className="label">Marital status</label>
          <select id="marital_status" name="marital_status" className="field" defaultValue="">
            <option value="">Prefer not to say</option>
            <option value="Single">Single</option>
            <option value="Married">Married</option>
            <option value="Divorced">Divorced</option>
            <option value="Widowed">Widowed</option>
            <option value="Life partner">Life partner</option>
          </select>
        </div>

        <Field label="Home language" name="home_language" />
      </Section>

      <Section title="2. The job you have started" note="HR confirms all of this when they check your form.">
        <div>
          <label htmlFor="divisionId" className="label">
            Which company do you work for?<span className="ml-1 text-red-600">*</span>
          </label>
          <select id="divisionId" name="divisionId" className="field" defaultValue={preselected ?? ""}>
            <option value="">Choose…</option>
            {divisions.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </div>

        <Field label="What you were hired as" name="claimed_job_title" placeholder="Driver, storeman, clerk…" />
        <Field label="Which department or branch" name="claimed_department" placeholder="Operations, Chatsworth…" />
        <Field label="The date you started, or are starting" name="claimed_start_date" type="date"
               hint="HR sets the date that goes on your record." />
        <TextArea label="Anything else HR should know" name="message"
                  placeholder="Who interviewed you, which manager you report to, anything unusual." />
      </Section>

      <Section title="3. How we reach you">
        <Field label="Cellphone number" name="cell_number" type="tel" required />
        <Field label="Another number" name="alternate_number" type="tel" />
        <Field label="Personal email" name="personal_email" type="email"
               hint="Used if you ever lose access to your work account." />
        <TextArea label="Home address" name="physical_address" required />
        <TextArea label="Postal address, if different" name="postal_address" />
      </Section>

      <Section title="4. Next of kin" note="Who we contact if something happens to you at work.">
        <Field label="Their name" name="kin_name" required />
        <Field label="Relationship to you" name="kin_relationship" required placeholder="Spouse, parent, sibling…" />
        <Field label="Their phone number" name="kin_phone" type="tel" required />
        <Field label="Another number for them" name="kin_alternate_phone" type="tel" />
      </Section>

      <Section title="5. Tax and funds" note="From your last payslip, IRP5 or SARS correspondence.">
        <Field label="Tax reference number" name="tax_number" required inputMode="numeric"
               hint="Ten digits, starting with 0, 1, 2, 3 or 9." />
        <Field label="UIF reference, if you know it" name="uif_reference" />
        <Field label="Medical aid scheme" name="medical_aid_scheme" />
        <Field label="Medical aid number" name="medical_aid_number" />
        <Field label="Main member, if not you" name="medical_aid_main_member" />
        <Field label="Provident or pension fund number" name="provident_fund_number" />
      </Section>

      <Section title="6. Where your salary is paid" note="Check this carefully. A wrong digit means your pay goes astray.">
        <Field label="Bank" name="bank_name" required />
        <Field label="Account number" name="bank_account_number" required inputMode="numeric" />
        <Field label="Branch code" name="bank_branch_code" required inputMode="numeric" />

        <div>
          <label htmlFor="bank_account_type" className="label">Account type</label>
          <select id="bank_account_type" name="bank_account_type" className="field" defaultValue="">
            <option value="">Choose…</option>
            <option value="Cheque">Cheque / current</option>
            <option value="Savings">Savings</option>
            <option value="Transmission">Transmission</option>
          </select>
        </div>

        <Field label="Account holder's name" name="bank_account_holder" required
               hint="If the account is not in your name, HR will need to know why." />
      </Section>

      <Section title="7. Driving and qualifications">
        <label className="flex items-center gap-2.5 text-sm text-ink-700">
          <input
            type="checkbox"
            checked={hasLicence}
            onChange={(e) => setHasLicence(e.target.checked)}
            className="h-4 w-4 accent-brand-700"
          />
          I hold a driving licence
        </label>

        {hasLicence ? (
          <>
            <Field label="Licence code" name="drivers_licence_code" placeholder="B, C1, EC…" />
            <Field label="Licence expires" name="drivers_licence_expiry" type="date"
                   hint="We will remind you before it lapses." />
            <Field label="PDP expires, if you hold one" name="pdp_expiry" type="date" />
          </>
        ) : (
          <>
            <input type="hidden" name="drivers_licence_code" value="" />
            <input type="hidden" name="drivers_licence_expiry" value="" />
            <input type="hidden" name="pdp_expiry" value="" />
          </>
        )}

        <Field label="Highest qualification" name="highest_qualification" />
        <TextArea label="Other skills or certificates" name="other_skills"
                  placeholder="Forklift, first aid, health and safety, anything else worth knowing." />
      </Section>

      <Section
        title="8. How you will sign in"
        note="Only once HR has approved you. Until then this password does nothing."
      >
        <Field label="Email address" name="email" type="email" required
               hint="Your work address if you have one, otherwise your own." />
        <Field label="Choose a password" name="password" type="password" required
               hint="At least eight characters. Do not use one you use anywhere else." />
        <Field label="Type the password again" name="confirm_password" type="password" required />
      </Section>

      <div className="card p-4">
        <label className="flex items-start gap-3">
          <input type="checkbox" name="declaration" className="mt-0.5 h-4 w-4 accent-brand-700" />
          <span className="text-sm leading-relaxed text-ink-700">
            I confirm that the information above is true and complete. I understand Avemel will use it to put me on
            payroll and pay my salary, that my account only exists once HR has approved it, and that giving false
            information may lead to disciplinary action.
          </span>
        </label>
      </div>

      <Alert tone="info">
        You will be asked for a copy of your ID and licence once you can sign in. Nothing is uploaded here.
      </Alert>

      <SubmitButton />
    </form>
  );
}

function Section({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <section className="card p-4">
      <h2 className="text-sm font-semibold text-ink-800">{title}</h2>
      {note ? <p className="mt-1 text-xs text-ink-500">{note}</p> : null}
      <div className="mt-4 space-y-4">{children}</div>
    </section>
  );
}

function Field({
  label, name, type = "text", required, placeholder, hint, inputMode,
}: {
  label: string; name: string; type?: string; required?: boolean;
  placeholder?: string; hint?: string; inputMode?: "numeric" | "tel" | "email" | "text";
}) {
  return (
    <div>
      <label htmlFor={name} className="label">
        {label}
        {required ? <span className="ml-1 text-red-600">*</span> : null}
      </label>
      <input
        id={name}
        name={name}
        type={type}
        inputMode={inputMode}
        placeholder={placeholder}
        autoComplete={type === "password" ? "new-password" : undefined}
        className="field"
      />
      {hint ? <p className="mt-1 text-xs text-ink-500">{hint}</p> : null}
    </div>
  );
}

function TextArea({
  label, name, required, placeholder,
}: {
  label: string; name: string; required?: boolean; placeholder?: string;
}) {
  return (
    <div>
      <label htmlFor={name} className="label">
        {label}
        {required ? <span className="ml-1 text-red-600">*</span> : null}
      </label>
      <textarea id={name} name={name} rows={3} placeholder={placeholder} className="field" />
    </div>
  );
}
