import type { SiteLocale } from "@forge/schema";
import type { MailMessage } from "./mailer";

/** The values of a stored submission: the inputs a visitor filled in, and the consent text they accepted. */
export type SubmissionData = Partial<
  Record<"name" | "email" | "phone" | "message" | "consent", string>
>;

const texts = {
  nb: {
    subject: (site: string) => `Ny melding fra nettsiden: ${site}`,
    intro: (site: string) => `Noen har sendt en melding fra kontaktskjemaet på ${site}.`,
    labels: {
      name: "Navn",
      email: "E-post",
      phone: "Telefon",
      message: "Melding",
      consent: "Samtykke",
    },
    sent: (time: string, page: string) => `Sendt ${time} fra siden ${page}.`,
    reply: "Svar på denne e-posten for å svare avsenderen.",
    at: " kl. ",
  },
  en: {
    subject: (site: string) => `New message from your website: ${site}`,
    intro: (site: string) => `Someone sent a message with the contact form on ${site}.`,
    labels: {
      name: "Name",
      email: "Email",
      phone: "Phone",
      message: "Message",
      consent: "Consent",
    },
    sent: (time: string, page: string) => `Sent ${time} from the page ${page}.`,
    reply: "Reply to this e-mail to answer the sender.",
    at: " ",
  },
} as const;

const osloParts = new Intl.DateTimeFormat("nb-NO", {
  timeZone: "Europe/Oslo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** The language of e-mails about a site: Norwegian for a site in bokmål or nynorsk, else English. */
export function mailLanguage(locale: SiteLocale): "nb" | "en" {
  return locale === "nb-NO" || locale === "nn-NO" ? "nb" : "en";
}

/** `26.11.2026 kl. 14:30` (Norwegian) or `26.11.2026 14:30` (English), in Norwegian time. */
export function osloDateTime(date: Date, locale: SiteLocale): string {
  const parts = osloParts.formatToParts(date);
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  const at = texts[mailLanguage(locale)].at;
  return `${part("day")}.${part("month")}.${part("year")}${at}${part("hour")}:${part("minute")}`;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/** The e-mail to the site about a submission, in the site's language, plain text and HTML. */
export function submissionMail(input: {
  to: string;
  siteName: string;
  locale: SiteLocale;
  data: SubmissionData;
  pagePath: string;
  createdAt: Date;
}): MailMessage {
  const text = texts[mailLanguage(input.locale)];
  const siteName = input.siteName.replace(/\s+/g, " ").trim();
  const fields = (["name", "email", "phone"] as const).flatMap((name) => {
    const value = input.data[name];
    return value ? [{ label: text.labels[name], value }] : [];
  });
  const { message, consent } = input.data;
  const sent = text.sent(osloDateTime(input.createdAt, input.locale), input.pagePath);

  const plain = [
    text.intro(siteName),
    "",
    ...fields.map((f) => `${f.label}: ${f.value}`),
    ...(message ? ["", `${text.labels.message}:`, message] : []),
    ...(consent ? ["", `${text.labels.consent}: ${consent}`] : []),
    "",
    sent,
    ...(input.data.email ? [text.reply] : []),
  ].join("\n");

  const paragraph = (value: string) =>
    `<p style="white-space:pre-wrap;margin:0 0 16px">${escapeHtml(value)}</p>`;
  const html = [
    '<div style="font-family:system-ui,sans-serif;font-size:16px;line-height:1.5;color:#1b1f24">',
    paragraph(text.intro(siteName)),
    fields.length > 0
      ? `<table style="border-collapse:collapse;margin:0 0 16px">${fields
          .map(
            (f) =>
              `<tr><th style="text-align:left;padding:2px 16px 2px 0;vertical-align:top">${escapeHtml(f.label)}</th><td style="padding:2px 0">${escapeHtml(f.value)}</td></tr>`,
          )
          .join("")}</table>`
      : "",
    message
      ? `<p style="margin:0"><strong>${escapeHtml(text.labels.message)}</strong></p>${paragraph(message)}`
      : "",
    consent ? paragraph(`${text.labels.consent}: ${consent}`) : "",
    `<p style="margin:0;color:#4b5563">${escapeHtml(sent)}${input.data.email ? `<br>${escapeHtml(text.reply)}` : ""}</p>`,
    "</div>",
  ].join("");

  return {
    to: input.to,
    ...(input.data.email && { replyTo: input.data.email }),
    subject: text.subject(siteName),
    text: plain,
    html,
  };
}
