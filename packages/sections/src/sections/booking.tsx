import { Button, Container, Link, Section, useRenderContext } from "@forge/kit";
import { bookingInputs, type SectionProps } from "@forge/schema";
import { type Messages, useMessages } from "../messages";
import { ContactDetails, headingId, SectionIntro } from "../parts";
import { cx, useTemplateStyle } from "../style";
import type { SectionComponentProps } from "../types";

const control =
  "mt-1 block w-full rounded-theme border border-text/30 bg-background px-3 py-2.5 text-text placeholder:text-muted focus-visible:border-primary";

type Input = keyof typeof bookingInputs;

/** What the booking script says: the section's texts, and what each rating from 1 to 5 is called. */
export type BookingTexts = Messages["booking"] & { ratings: string[] };

function Field({
  sectionId,
  name,
  mode,
  messages,
  label,
  prompt,
}: {
  sectionId: string;
  name: Input;
  mode: "required" | "optional" | "hidden";
  messages: Messages["booking"];
  label?: string;
  prompt?: string;
}) {
  if (mode === "hidden") return null;
  const id = `${sectionId}-booking-${name}`;
  const { maxLength } = bookingInputs[name];
  const types: Record<Input, { type?: string; autoComplete?: string }> = {
    name: { autoComplete: "name" },
    email: { type: "email", autoComplete: "email" },
    phone: { type: "tel", autoComplete: "tel" },
    address: { autoComplete: "street-address" },
    comment: {},
  };
  return (
    <div>
      <label htmlFor={id} className="font-medium">
        {label || messages[name]}
        {mode === "optional" && (
          <>
            {" "}
            <span className="font-normal text-muted">({messages.optional})</span>
          </>
        )}
      </label>
      {prompt && (
        <p id={`${id}-prompt`} className="text-sm text-muted">
          {prompt}
        </p>
      )}
      {name === "comment" ? (
        <textarea
          id={id}
          name="comment"
          aria-describedby={prompt ? `${id}-prompt` : undefined}
          rows={3}
          maxLength={maxLength}
          required={mode === "required"}
          className={cx(control, "rounded-box")}
        />
      ) : (
        <input
          id={id}
          name={name}
          {...types[name]}
          maxLength={maxLength}
          required={mode === "required"}
          className={control}
        />
      )}
    </div>
  );
}

/**
 * The booking. The page holds a form for the visitor's details; the booking script asks
 * the site for the services and free times, builds the choices around the form and sends
 * it. In a preview it shows the draft's offer and the whole form, and sends nothing. Its
 * texts travel in `data-texts`: the script puts the section's own message for closed booking
 * in place of the standard text once the site has answered that nothing can be booked.
 */
function Booking({ sectionId, props }: { sectionId: string; props: SectionProps["booking"] }) {
  const context = useRenderContext();
  const { booking: messages, rating } = useMessages();
  const business = context.site.business;
  const preview = context.mode === "preview";
  const closed = (
    <div className="space-y-4">
      <p data-booking-closed-text className="whitespace-pre-line">
        {messages.closed}
      </p>
      {(business?.phone || business?.email) && (
        <ContactDetails address={[]} phone={business.phone} email={business.email} />
      )}
    </div>
  );
  if (!context.booking)
    return preview ? (
      <p className="rounded-box border border-dashed border-text/30 p-4 text-muted">
        {messages.preview}
      </p>
    ) : (
      closed
    );
  const turnstileSiteKey = preview ? undefined : context.form?.turnstileSiteKey;
  const texts = {
    ...messages,
    closed: props.closedMessage?.trim() || messages.closed,
    confirmed: props.successMessage || messages.confirmed,
    requested: props.successMessage
      ? `${messages.statusRequested}. ${props.successMessage}`
      : messages.requested,
    ratings: [1, 2, 3, 4, 5].map(rating),
  } satisfies BookingTexts;
  return (
    <div
      data-forge-booking
      data-endpoint={context.booking.action(sectionId)}
      data-locale={context.locale}
      data-texts={JSON.stringify(texts)}
      data-preview={preview ? "" : undefined}
    >
      <p data-booking-loading hidden className="text-muted">
        {messages.loading}
      </p>
      <noscript>{closed}</noscript>
      <div data-booking-closed hidden>
        {closed}
      </div>
      <div data-booking-app hidden className="space-y-6">
        <div data-booking-steps className="space-y-6" />
        <form data-booking-form hidden className="space-y-4">
          <Field sectionId={sectionId} name="name" mode="required" messages={messages} />
          <Field sectionId={sectionId} name="email" mode="required" messages={messages} />
          <Field sectionId={sectionId} name="phone" mode={props.phoneInput} messages={messages} />
          <Field
            sectionId={sectionId}
            name="address"
            mode={props.addressInput}
            messages={messages}
          />
          <Field
            sectionId={sectionId}
            name="comment"
            mode={props.commentInput}
            messages={messages}
            label={props.commentLabel?.trim()}
            prompt={props.commentPrompt?.trim()}
          />
          {props.consentText && (
            <div className="flex items-start gap-3">
              <input
                id={`${sectionId}-booking-consent`}
                name="consent"
                type="checkbox"
                value="yes"
                required
                className="mt-1 size-4 shrink-0 accent-primary"
              />
              <label htmlFor={`${sectionId}-booking-consent`} className="whitespace-pre-line">
                {props.consentText}
              </label>
            </div>
          )}
          {props.privacyLink && (
            <p>
              <Link
                to={props.privacyLink}
                className="inline-flex min-h-11 items-center underline"
              />
            </p>
          )}
          <div className="absolute -left-[9999px] h-px w-px overflow-hidden" aria-hidden="true">
            <label htmlFor={`${sectionId}-booking-website`}>{messages.honeypot}</label>
            <input
              id={`${sectionId}-booking-website`}
              name="website"
              tabIndex={-1}
              autoComplete="off"
            />
          </div>
          <input type="hidden" name="_ts" value={context.form?.token(sectionId) ?? ""} />
          {turnstileSiteKey && <div className="cf-turnstile" data-sitekey={turnstileSiteKey} />}
          <Button type="submit">{messages.submit}</Button>
        </form>
        <p
          role="status"
          aria-live="polite"
          className="font-medium empty:hidden"
          data-booking-status
        />
      </div>
    </div>
  );
}

export function BookingSection({ id, variant, props }: SectionComponentProps<"booking">) {
  const style = useTemplateStyle();
  const centered = variant === "centered";
  return (
    <Section id={id} labelledBy={props.heading ? headingId(id) : undefined} className="relative">
      <Container width={centered ? "narrow" : "default"}>
        {centered ? (
          <>
            <SectionIntro sectionId={id} heading={props.heading} intro={props.intro} />
            <div className={style.card}>
              <Booking sectionId={id} props={props} />
            </div>
          </>
        ) : (
          <div className="grid gap-12 md:grid-cols-[2fr_3fr]">
            <SectionIntro
              sectionId={id}
              heading={props.heading}
              intro={props.intro}
              align="start"
            />
            <div className={style.card}>
              <Booking sectionId={id} props={props} />
            </div>
          </div>
        )}
      </Container>
    </Section>
  );
}
