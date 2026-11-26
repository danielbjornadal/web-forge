import { Button, Container, Heading, Section, useRenderContext } from "@forge/kit";
import { weeklyRows } from "../hours";
import { useMessages } from "../messages";
import { addressLines, ContactDetails, headingId, SectionIntro } from "../parts";
import { cx, useTemplateStyle } from "../style";
import type { SectionComponentProps } from "../types";
import { HoursTable } from "./opening-hours";

const input =
  "mt-1 block w-full rounded-theme border border-text/30 bg-background px-3 py-2.5 text-text placeholder:text-muted focus-visible:border-primary";

/**
 * The contact form. It posts to the site's form endpoint without script; the
 * site script sends it in the background and shows the result in the status line.
 * `website` is a honeypot and `_ts` the time the form was rendered.
 */
function ContactForm({ sectionId }: { sectionId: string }) {
  const context = useRenderContext();
  const { form } = useMessages();
  const fieldId = (name: string) => `${sectionId}-${name}`;
  return (
    <form
      method="post"
      action={context.formAction(sectionId)}
      className="space-y-4"
      data-forge-form
      data-sending={form.sending}
      data-sent={form.sent}
      data-failed={form.failed}
    >
      <Heading level={3} className="text-xl font-semibold">
        {form.heading}
      </Heading>
      <div>
        <label htmlFor={fieldId("name")} className="font-medium">
          {form.name}
        </label>
        <input
          id={fieldId("name")}
          name="name"
          required
          autoComplete="name"
          maxLength={120}
          className={input}
        />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor={fieldId("email")} className="font-medium">
            {form.email}
          </label>
          <input
            id={fieldId("email")}
            name="email"
            type="email"
            required
            autoComplete="email"
            maxLength={254}
            className={input}
          />
        </div>
        <div>
          <label htmlFor={fieldId("phone")} className="font-medium">
            {form.phone} <span className="font-normal text-muted">({form.optional})</span>
          </label>
          <input
            id={fieldId("phone")}
            name="phone"
            type="tel"
            autoComplete="tel"
            maxLength={40}
            className={input}
          />
        </div>
      </div>
      <div>
        <label htmlFor={fieldId("message")} className="font-medium">
          {form.message}
        </label>
        <textarea
          id={fieldId("message")}
          name="message"
          required
          rows={5}
          maxLength={5000}
          className={input}
        />
      </div>
      <div className="absolute -left-[9999px] h-px w-px overflow-hidden" aria-hidden="true">
        <label htmlFor={fieldId("website")}>{form.honeypot}</label>
        <input id={fieldId("website")} name="website" tabIndex={-1} autoComplete="off" />
      </div>
      <input type="hidden" name="_ts" value={String(context.renderedAt)} />
      <Button type="submit">{form.submit}</Button>
      <p role="status" aria-live="polite" className="min-h-6 font-medium" data-form-status />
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
      <Container width={centered ? "narrow" : "default"}>
        {centered ? (
          <>
            <SectionIntro sectionId={id} heading={props.heading} intro={props.intro} />
            <div className="flex justify-center">{details}</div>
            <div className={cx(style.card, "mt-12")}>
              <ContactForm sectionId={id} />
            </div>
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
            <div className={style.card}>
              <ContactForm sectionId={id} />
            </div>
          </div>
        )}
      </Container>
    </Section>
  );
}
