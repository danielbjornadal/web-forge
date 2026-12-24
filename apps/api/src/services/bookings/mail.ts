import type { SiteLocale } from "@forge/schema";
import { bookingZone } from "@forge/schema";
import type { MailMessage } from "../forms/mailer";
import { mailLanguage } from "../forms/message";

/** What a customer is told about their booking. */
export type CustomerMailKind =
  | "requested"
  | "confirmed"
  | "declined"
  | "cancelled"
  | "moved"
  | "reminder"
  | "feedback";

/** What an employee or the business is told about a booking. */
export type StaffMailKind = "new" | "cancelled" | "moved";

export type BookingMailFacts = {
  siteName: string;
  locale: SiteLocale;
  serviceName: string;
  employeeName: string;
  startsAt: Date;
  endsAt: Date;
  arrivalWindow: boolean;
  customerName: string;
  /** How the customer reaches the business: its phone and e-mail, when the site has them. */
  business: { phone?: string; email?: string };
  /** Where the customer sees and cancels the booking and gives feedback on it, when they can. */
  manageUrl?: string;
};

const texts = {
  nb: {
    customerSubject: {
      requested: (site: string) => `Vi har fått bestillingen din – ${site}`,
      confirmed: (site: string) => `Bestillingen din er bekreftet – ${site}`,
      declined: (site: string) => `Vi kan dessverre ikke ta imot bestillingen – ${site}`,
      cancelled: (site: string) => `Bestillingen din er avlyst – ${site}`,
      moved: (site: string) => `Bestillingen din er flyttet – ${site}`,
      reminder: (site: string) => `Påminnelse om bestillingen din – ${site}`,
      feedback: (site: string) => `Hvordan var det? Gi oss en tilbakemelding – ${site}`,
    },
    customerIntro: {
      requested: "Takk for bestillingen. Vi sender en ny e-post når den er bekreftet.",
      confirmed: "Bestillingen din er bekreftet.",
      declined:
        "Vi kan dessverre ikke ta imot denne bestillingen. Velg gjerne en annen tid på nettsiden.",
      cancelled: "Bestillingen din er avlyst.",
      moved: "Bestillingen din er flyttet til et nytt tidspunkt.",
      reminder: "Dette er en påminnelse om bestillingen din.",
      feedback: "Takk for at du brukte oss. Vi vil gjerne høre hva du syntes.",
    },
    staffSubject: {
      new: (service: string, when: string) => `Ny bestilling: ${service} ${when}`,
      cancelled: (service: string, when: string) => `Avlyst: ${service} ${when}`,
      moved: (service: string, when: string) => `Flyttet: ${service} til ${when}`,
    },
    staffIntro: {
      new: (customer: string) => `Ny bestilling fra ${customer}.`,
      cancelled: (customer: string) => `Bestillingen til ${customer} er avlyst.`,
      moved: (customer: string) => `Bestillingen til ${customer} er flyttet.`,
    },
    labels: {
      service: "Tjeneste",
      employee: "Hos",
      when: "Tid",
      arrival: "Ankomst",
      customer: "Kunde",
    },
    manage: "Se eller avbestill bestillingen:",
    feedback: "Gi en vurdering og skriv en kommentar:",
    feedbackStop: "Vil du ikke få slike e-poster fra oss, kan du si nei til dem på samme side.",
    contact: "Spørsmål? Kontakt oss:",
    at: " kl. ",
  },
  en: {
    customerSubject: {
      requested: (site: string) => `We have received your booking – ${site}`,
      confirmed: (site: string) => `Your booking is confirmed – ${site}`,
      declined: (site: string) => `We cannot take your booking – ${site}`,
      cancelled: (site: string) => `Your booking is cancelled – ${site}`,
      moved: (site: string) => `Your booking has moved – ${site}`,
      reminder: (site: string) => `A reminder of your booking – ${site}`,
      feedback: (site: string) => `How was it? Give us your feedback – ${site}`,
    },
    customerIntro: {
      requested: "Thank you for your booking. We will e-mail you again once it is confirmed.",
      confirmed: "Your booking is confirmed.",
      declined:
        "Unfortunately we cannot take this booking. You are welcome to choose another time on our website.",
      cancelled: "Your booking is cancelled.",
      moved: "Your booking has moved to a new time.",
      reminder: "This is a reminder of your booking.",
      feedback: "Thank you for choosing us. We would like to hear what you thought.",
    },
    staffSubject: {
      new: (service: string, when: string) => `New booking: ${service} ${when}`,
      cancelled: (service: string, when: string) => `Cancelled: ${service} ${when}`,
      moved: (service: string, when: string) => `Moved: ${service} to ${when}`,
    },
    staffIntro: {
      new: (customer: string) => `${customer} has a new booking.`,
      cancelled: (customer: string) => `The booking of ${customer} is cancelled.`,
      moved: (customer: string) => `The booking of ${customer} has moved.`,
    },
    labels: {
      service: "Service",
      employee: "With",
      when: "Time",
      arrival: "Arrival window",
      customer: "Customer",
    },
    manage: "See or cancel the booking:",
    feedback: "Give a rating and write a comment:",
    feedbackStop:
      "If you do not want such e-mails from us, you can say no to them on the same page.",
    contact: "Questions? Get in touch:",
    at: ", ",
  },
} as const;

const textsFor = (locale: SiteLocale) => texts[mailLanguage(locale)];

const dateFormats = {
  nb: new Intl.DateTimeFormat("nb-NO", {
    timeZone: bookingZone,
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }),
  en: new Intl.DateTimeFormat("en-GB", {
    timeZone: bookingZone,
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }),
};

const timeFormat = new Intl.DateTimeFormat("nb-NO", {
  timeZone: bookingZone,
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** `fredag 4. desember 2026 kl. 10:00` or `Friday 4 December 2026, 10:00`, in Norwegian time. */
export function bookingWhen(date: Date, locale: SiteLocale): string {
  const lang = mailLanguage(locale);
  const day = dateFormats[lang].format(date).replace(/,/g, "");
  return `${day}${texts[lang].at}${timeFormat.format(date)}`;
}

function whenFact(facts: BookingMailFacts) {
  const { labels } = textsFor(facts.locale);
  const start = bookingWhen(facts.startsAt, facts.locale);
  return facts.arrivalWindow
    ? { label: labels.arrival, value: `${start}–${timeFormat.format(facts.endsAt)}` }
    : { label: labels.when, value: start };
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

const oneLine = (value: string) => value.replace(/\s+/g, " ").trim();

/** Plain text and HTML of paragraphs, a table of facts and a closing line or two. */
function message(
  to: string,
  subject: string,
  intro: string,
  facts: { label: string; value: string }[],
  closing: { text: string; link?: string }[],
  replyTo?: string,
): MailMessage {
  const plain = [
    intro,
    "",
    ...facts.map((f) => `${f.label}: ${f.value}`),
    ...closing.flatMap((c) => ["", c.link ? `${c.text}\n${c.link}` : c.text]),
  ].join("\n");
  const html = [
    '<div style="font-family:system-ui,sans-serif;font-size:16px;line-height:1.5;color:#1b1f24">',
    `<p style="margin:0 0 16px">${escapeHtml(intro)}</p>`,
    `<table style="border-collapse:collapse;margin:0 0 16px">${facts
      .map(
        (f) =>
          `<tr><th style="text-align:left;padding:2px 16px 2px 0;vertical-align:top">${escapeHtml(f.label)}</th><td style="padding:2px 0">${escapeHtml(f.value)}</td></tr>`,
      )
      .join("")}</table>`,
    ...closing.map(
      (c) =>
        `<p style="margin:0 0 16px">${escapeHtml(c.text)}${c.link ? `<br><a href="${escapeHtml(c.link)}">${escapeHtml(c.link)}</a>` : ""}</p>`,
    ),
    "</div>",
  ].join("");
  return { to, ...(replyTo && { replyTo }), subject: oneLine(subject), text: plain, html };
}

/** The e-mail to the customer about their booking, in the site's language. */
export function customerMail(
  kind: CustomerMailKind,
  to: string,
  facts: BookingMailFacts,
): MailMessage {
  const text = textsFor(facts.locale);
  const site = oneLine(facts.siteName);
  const contact = [facts.business.phone, facts.business.email].filter(Boolean).join(" · ");
  const link = facts.manageUrl;
  const links =
    !link || kind === "declined" || kind === "cancelled"
      ? []
      : kind === "feedback"
        ? [{ text: text.feedback, link }, { text: text.feedbackStop }]
        : [{ text: text.manage, link }];
  return message(
    to,
    text.customerSubject[kind](site),
    text.customerIntro[kind],
    [
      { label: text.labels.service, value: facts.serviceName },
      { label: text.labels.employee, value: facts.employeeName },
      whenFact(facts),
    ],
    [...links, ...(contact ? [{ text: `${text.contact} ${contact}` }] : [])],
    facts.business.email,
  );
}

/** The e-mail to an employee or the business about a booking, in the site's language. */
export function staffMail(kind: StaffMailKind, to: string, facts: BookingMailFacts): MailMessage {
  const text = textsFor(facts.locale);
  const when = whenFact(facts);
  return message(
    to,
    text.staffSubject[kind](facts.serviceName, when.value),
    text.staffIntro[kind](oneLine(facts.customerName)),
    [
      { label: text.labels.customer, value: facts.customerName },
      { label: text.labels.service, value: facts.serviceName },
      { label: text.labels.employee, value: facts.employeeName },
      when,
    ],
    [],
  );
}
