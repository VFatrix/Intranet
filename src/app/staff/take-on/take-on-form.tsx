"use client";

import { useActionState, useState } from "react";
import { useFormStatus } from "react-dom";
import { submitTakeOn } from "./actions";
import { Alert, Card, ErrorList } from "@/components/ui";
import type { SaveResult } from "@/lib/take-on";

function Buttons() {
  const { pending } = useFormStatus();
  return (
    <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
      <button type="submit" name="intent" value="draft" className="btn-secondary justify-center" disabled={pending}>
        Save and finish later
      </button>
      <button type="submit" name="intent" value="submit" className="btn-primary !py-3 sm:w-auto" disabled={pending}>
        {pending ? "Sending…" : "Submit to HR"}
      </button>
    </div>
  );
}

export function TakeOnForm({ name, details }: { name: string; details: Record<string, string> }) {
  const [state, action] = useActionState(submitTakeOn, { errors: [] } as SaveResult);
  const [idType, setIdType] = useState(details.id_type || "SA_ID");
  const [hasLicence, setHasLicence] = useState(Boolean(details.drivers_licence_code));

  const v = (field: string) => details[field] ?? "";

  return (
    <form action={action} className="space-y-5">
      <ErrorList errors={state.errors} />

      {state.attachmentWarnings?.length ? (
        <Alert tone="warn">
          Your take-on information was saved, but these attachments could not be confirmed: {state.attachmentWarnings.join(" ")}
        </Alert>
      ) : null}

      {state.status === "DRAFT" ? (
        <Alert tone="success">Saved. You can come back and finish this whenever you like.</Alert>
      ) : null}

      <Section title="1. Your details" note="Exactly as they appear on your identity document.">
        <Field label="Full names" name="full_names" defaultValue={v("full_names")} required
               placeholder={name} />
        <Field label="Name you go by" name="preferred_name" defaultValue={v("preferred_name")} />

        <div>
          <label htmlFor="id_type" className="label">
            What identity document do you have?
          </label>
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
          defaultValue={v("id_number")}
          required
          inputMode="numeric"
          hint={idType === "SA_ID" ? "Thirteen digits." : undefined}
        />
        {idType !== "SA_ID" ? (
          <Field label="Country of issue" name="passport_country" defaultValue={v("passport_country")} />
        ) : null}

        <Field label="Date of birth" name="date_of_birth" type="date" defaultValue={v("date_of_birth")} required />

        <div>
          <label htmlFor="gender" className="label">Gender</label>
          <select id="gender" name="gender" defaultValue={v("gender")} className="field">
            <option value="">Prefer not to say</option>
            <option value="Female">Female</option>
            <option value="Male">Male</option>
            <option value="Other">Other</option>
          </select>
        </div>

        <Field label="Nationality" name="nationality" defaultValue={v("nationality")} placeholder="South African" />

        <div>
          <label htmlFor="marital_status" className="label">Marital status</label>
          <select id="marital_status" name="marital_status" defaultValue={v("marital_status")} className="field">
            <option value="">Prefer not to say</option>
            <option value="Single">Single</option>
            <option value="Married">Married</option>
            <option value="Divorced">Divorced</option>
            <option value="Widowed">Widowed</option>
            <option value="Life partner">Life partner</option>
          </select>
        </div>

        <Field label="Home language" name="home_language" defaultValue={v("home_language")} />
      </Section>

      <Section title="2. How we reach you">
        <Field label="Cellphone number" name="cell_number" type="tel" defaultValue={v("cell_number")} required />
        <Field label="Another number" name="alternate_number" type="tel" defaultValue={v("alternate_number")} />
        <Field label="Personal email" name="personal_email" type="email" defaultValue={v("personal_email")}
               hint="Used if you ever lose access to your work account." />
        <TextArea label="Home address" name="physical_address" defaultValue={v("physical_address")} required />
        <TextArea label="Postal address, if different" name="postal_address" defaultValue={v("postal_address")} />
      </Section>

      <Section
        title="3. Next of kin"
        note="Who we contact if something happens to you at work. Please make sure they know."
      >
        <Field label="Their name" name="kin_name" defaultValue={v("kin_name")} required />
        <Field label="Relationship to you" name="kin_relationship" defaultValue={v("kin_relationship")} required
               placeholder="Spouse, parent, sibling…" />
        <Field label="Their phone number" name="kin_phone" type="tel" defaultValue={v("kin_phone")} required />
        <Field label="Another number for them" name="kin_alternate_phone" type="tel"
               defaultValue={v("kin_alternate_phone")} />
      </Section>

      <Section title="4. Tax and funds" note="From your last payslip, IRP5 or SARS correspondence.">
        <Field label="Tax reference number" name="tax_number" defaultValue={v("tax_number")} required
               inputMode="numeric" hint="Ten digits, starting with 0, 1, 2, 3 or 9." />
        <Field label="UIF reference, if you know it" name="uif_reference" defaultValue={v("uif_reference")} />
        <Field label="Medical aid scheme" name="medical_aid_scheme" defaultValue={v("medical_aid_scheme")} />
        <Field label="Medical aid number" name="medical_aid_number" defaultValue={v("medical_aid_number")} />
        <Field label="Main member, if not you" name="medical_aid_main_member"
               defaultValue={v("medical_aid_main_member")} />
        <Field label="Provident or pension fund number" name="provident_fund_number"
               defaultValue={v("provident_fund_number")} />
      </Section>

      <Section
        title="5. Where your salary is paid"
        note="Check this carefully. A wrong digit means your pay goes astray."
      >
        <Field label="Bank" name="bank_name" defaultValue={v("bank_name")} required />
        <Field label="Account number" name="bank_account_number" defaultValue={v("bank_account_number")} required
               inputMode="numeric" />
        <Field label="Branch code" name="bank_branch_code" defaultValue={v("bank_branch_code")} required
               inputMode="numeric" />

        <div>
          <label htmlFor="bank_account_type" className="label">Account type</label>
          <select id="bank_account_type" name="bank_account_type" defaultValue={v("bank_account_type")} className="field">
            <option value="">Choose…</option>
            <option value="Cheque">Cheque / current</option>
            <option value="Savings">Savings</option>
            <option value="Transmission">Transmission</option>
          </select>
        </div>

        <Field label="Account holder's name" name="bank_account_holder" defaultValue={v("bank_account_holder")}
               required hint="If the account is not in your name, HR will need to know why." />
      </Section>

      <Section title="6. Driving and qualifications">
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
            <Field label="Licence code" name="drivers_licence_code" defaultValue={v("drivers_licence_code")}
                   placeholder="B, C1, EC…" />
            <Field label="Licence expires" name="drivers_licence_expiry" type="date"
                   defaultValue={v("drivers_licence_expiry")}
                   hint="We will remind you before it lapses." />
            <Field label="PDP expires, if you hold one" name="pdp_expiry" type="date" defaultValue={v("pdp_expiry")} />
          </>
        ) : (
          <>
            <input type="hidden" name="drivers_licence_code" value="" />
            <input type="hidden" name="drivers_licence_expiry" value="" />
            <input type="hidden" name="pdp_expiry" value="" />
          </>
        )}

        <Field label="Highest qualification" name="highest_qualification" defaultValue={v("highest_qualification")} />
        <TextArea label="Other skills or certificates" name="other_skills" defaultValue={v("other_skills")}
                  placeholder="Forklift, first aid, health and safety, anything else worth knowing." />
      </Section>

      <Section title="7. Documents" note="Photograph them with your phone — a clear picture is fine.">
        <FileField label="Copy of your ID or passport" name="id_copy" />
        {hasLicence ? <FileField label="Copy of your driving licence" name="licence_copy" /> : null}
        <FileField label="Signed paper take-on form, if you have one" name="signed_form" />
      </Section>

      <Card>
        <label className="flex items-start gap-3">
          <input
            type="checkbox"
            name="declaration"
            defaultChecked={details.declaration_accepted === "1"}
            className="mt-0.5 h-4 w-4 accent-brand-700"
          />
          <span className="text-sm leading-relaxed text-ink-700">
            I confirm that the information above is true and complete. I understand Avemel will use it to put me on
            payroll and pay my salary, and that giving false information may lead to disciplinary action. I will tell
            HR if any of it changes.
          </span>
        </label>
      </Card>

      <Buttons />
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
  label, name, defaultValue, type = "text", required, placeholder, hint, inputMode,
}: {
  label: string; name: string; defaultValue?: string; type?: string; required?: boolean;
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
        defaultValue={defaultValue}
        placeholder={placeholder}
        className="field"
      />
      {hint ? <p className="mt-1 text-xs text-ink-500">{hint}</p> : null}
    </div>
  );
}

function TextArea({
  label, name, defaultValue, required, placeholder,
}: {
  label: string; name: string; defaultValue?: string; required?: boolean; placeholder?: string;
}) {
  return (
    <div>
      <label htmlFor={name} className="label">
        {label}
        {required ? <span className="ml-1 text-red-600">*</span> : null}
      </label>
      <textarea id={name} name={name} rows={3} defaultValue={defaultValue} placeholder={placeholder} className="field" />
    </div>
  );
}

function FileField({ label, name }: { label: string; name: string }) {
  return (
    <div>
      <label htmlFor={name} className="label">{label}</label>
      <input
        id={name}
        type="file"
        name={name}
        accept=".pdf,.jpg,.jpeg,.png,.heic,.webp"
        className="w-full rounded-lg border border-dashed border-ink-300 bg-ink-50 px-3 py-3 text-sm text-ink-600 file:mr-3 file:rounded-md file:border-0 file:bg-brand-700 file:px-3 file:py-1.5 file:text-sm file:font-semibold file:text-white"
      />
    </div>
  );
}
