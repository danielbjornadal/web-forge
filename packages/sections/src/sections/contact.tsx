import { Button, Container, Heading, Link, Section, useRenderContext } from "@forge/kit";
import {
  type ContactFormField,
  type ContactFormInput,
  contactFormFields,
  contactFormInputs,
  type SectionProps,
} from "@forge/schema";
import { weeklyRows } from "../hours";
import { type Messages, useMessages } from "../messages";
import { addressLines, ContactDetails, headingId, SectionIntro } from "../parts";
import { cx, useTemplateStyle } from "../style";
import type { SectionComponentProps } from "../types";
import { HoursTable } from "./opening-hours";

const control =
  "mt-1 block w-full border border-text/30 bg-background px-3 py-2.5 text-text placeholder:text-muted focus-visible:border-primary";

const inputAttributes: Record<
  Exclude<ContactFormInput, "message">,
  { type?: string; autoComplete: string }
> = {
  name: { autoComplete: "name" },
  email: { type: "email", autoComplete: "email" },
  phone: { type: "tel", autoComplete: "tel" },
};

function FormInput({
  sectionId,
  field,
  messages,
}: {
  sectionId: string;
  field: ContactFormField;
  messages: Messages["form"];
}) {
  const id = `${sectionId}-${field.name}`;
  const { maxLength } = contactFormInputs[field.name];
  return (
    <div>
      <label htmlFor={id} className="font-medium">
        {messages[field.name]}
        {!field.required && (
          <>
            {" "}
            <span className="font-normal text-muted">({messages.optional})</span>
          </>
        )}
      </label>
      {field.name === "message" ? (
        <textarea
          id={id}
          name="message"
          required={field.required}
          rows={5}
          maxLength={maxLength}
          className={cx(control, "rounded-box")}
        />
      ) : (
        <input
          id={id}
          name={field.name}
          {...inputAttributes[field.name]}
          required={field.required}
          maxLength={maxLength}
          className={cx(control, "rounded-theme")}
        />
      )}
    </div>
  );
}

/**
 * The contact form. It posts to the site's form endpoint without script and the page
 * shows the outcome after the redirect; the site script sends it in the background and
 * shows the outcome in the status line. `website` is a honeypot and `_ts` the signed
 * time the form was rendered.
 */
function ContactForm({ sectionId, props }: { sectionId: string; props: SectionProps["contact"] }) {
  const context = useRenderContext();
  const { form } = useMessages();
  const fields = contactFormFields(props);
  const sent = props.successMessage || form.sent;
  const result = context.form?.result;
  const turnstileSiteKey =
    context.mode === "published" ? context.form?.turnstileSiteKey : undefined;
  return (
    <form
      method="post"
      action={context.formAction(sectionId)}
      className="space-y-4"
      data-forge-form
      data-sending={form.sending}
      data-sent={sent}
      data-failed={form.failed}
    >
      <Heading level={3} className="text-xl font-semibold">
        {props.formHeading || form.heading}
      </Heading>
      <p role="status" aria-live="polite" className="font-medium empty:hidden" data-form-status>
        {result === "sent" ? sent : result === "error" ? form.failed : null}
      </p>
      {fields.map((field) => (
        <FormInput key={field.name} sectionId={sectionId} field={field} messages={form} />
      ))}
      {props.consentText && (
        <div className="flex items-start gap-3">
          <input
            id={`${sectionId}-consent`}
            name="consent"
            type="checkbox"
            value="yes"
            required
            className="mt-1 size-4 shrink-0 accent-primary"
          />
          <label htmlFor={`${sectionId}-consent`} className="whitespace-pre-line">
            {props.consentText}
          </label>
        </div>
      )}
      {props.privacyLink && (
        <p>
          <Link to={props.privacyLink} className="inline-flex min-h-11 items-center underline" />
        </p>
      )}
      <div className="absolute -left-[9999px] h-px w-px overflow-hidden" aria-hidden="true">
        <label htmlFor={`${sectionId}-website`}>{form.honeypot}</label>
        <input id={`${sectionId}-website`} name="website" tabIndex={-1} autoComplete="off" />
      </div>
      <input type="hidden" name="_ts" value={context.form?.token(sectionId) ?? ""} />
      {turnstileSiteKey && <div className="cf-turnstile" data-sitekey={turnstileSiteKey} />}
      <Button type="submit">{form.submit}</Button>
    </form>
  );
}

export function ContactSection({ id, variant, props }: SectionComponentProps<"contact">) {
  const context = useRenderContext();
  const messages = useMessages();
  const style = useTemplateStyle();
  const business = context.site.business;
  const address = props.address ? props.address.split("\n") : addressLines(business?.address);
  const phone = props.phone || business?.phone;
  const email = props.email || business?.email;
  const hours =
    props.showOpeningHours && business?.openingHours
      ? weeklyRows(business.openingHours, context.locale, messages.closed)
      : [];
  const centered = variant === "centered";
  const form = props.showForm ? <ContactForm sectionId={id} props={props} /> : null;

  const details = (
    <div className="space-y-8">
      <ContactDetails address={address} phone={phone} email={email} fields className="text-lg" />
      {hours.length > 0 && (
        <div>
          <Heading level={3} className="mb-2 text-lg font-semibold">
            {messages.openingHours}
          </Heading>
          <HoursTable rows={hours} />
        </div>
      )}
    </div>
  );

  return (
    <Section id={id} labelledBy={props.heading ? headingId(id) : undefined} className="relative">
      <Container width={centered || !form ? "narrow" : "default"}>
        {centered || !form ? (
          <>
            <SectionIntro sectionId={id} heading={props.heading} intro={props.intro} />
            <div className="flex justify-center">{details}</div>
            {form && <div className={cx(style.card, "mt-12")}>{form}</div>}
          </>
        ) : (
          <div className="grid gap-12 md:grid-cols-2">
            <div>
              <SectionIntro
                sectionId={id}
                heading={props.heading}
                intro={props.intro}
                align="start"
              />
              {details}
            </div>
            <div className={style.card}>{form}</div>
          </div>
        )}
      </Container>
    </Section>
  );
}
