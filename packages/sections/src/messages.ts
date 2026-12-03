import { useRenderContext } from "@forge/kit";
import type { SiteLocale } from "@forge/schema";

/** Interface text the sections show, in each site locale. */
export type Messages = {
  skipToContent: string;
  home: string;
  menu: string;
  mainNavigation: string;
  footerNavigation: string;
  close: string;
  previous: string;
  next: string;
  closed: string;
  today: string;
  openingHours: string;
  specialHours: string;
  address: string;
  phone: string;
  email: string;
  followUs: string;
  /** The label of the menu and links to the site's other languages. */
  language: string;
  socialLink: (network: string) => string;
  rating: (stars: number) => string;
  openMap: string;
  mapTitle: (address: string) => string;
  videoTitle: string;
  download: string;
  viewLarger: string;
  /** When a section's data was fetched: `Oppdatert 03.12.2026 kl. 15:30`. */
  updated: (time: string) => string;
  form: {
    heading: string;
    name: string;
    email: string;
    phone: string;
    message: string;
    optional: string;
    honeypot: string;
    submit: string;
    sending: string;
    sent: string;
    failed: string;
  };
  booking: {
    /** Shown without script, and while booking is off: how to book instead. */
    closed: string;
    preview: string;
    chooseService: string;
    chooseEmployee: string;
    anyone: string;
    chooseTime: string;
    noTimes: string;
    earlier: string;
    later: string;
    loading: string;
    name: string;
    email: string;
    phone: string;
    comment: string;
    optional: string;
    honeypot: string;
    submit: string;
    sending: string;
    confirmed: string;
    requested: string;
    failed: string;
    slotTaken: string;
    change: string;
    manageTitle: string;
    cancel: string;
    cancelled: string;
    cannotCancel: string;
    linkInvalid: string;
    statusConfirmed: string;
    statusRequested: string;
    statusCancelled: string;
    minutes: string;
    with: string;
  };
  previewIssue: string;
  previewIssues: (count: number) => string;
  notFound: { title: string; heading: string; text: string; home: string };
};

const nb: Messages = {
  skipToContent: "Hopp til innholdet",
  home: "Forsiden",
  menu: "Meny",
  mainNavigation: "Hovedmeny",
  footerNavigation: "Lenker i bunnteksten",
  close: "Lukk",
  previous: "Forrige",
  next: "Neste",
  closed: "Stengt",
  today: "I dag",
  openingHours: "Åpningstider",
  specialHours: "Avvikende åpningstider",
  address: "Adresse",
  phone: "Telefon",
  email: "E-post",
  followUs: "Følg oss",
  language: "Språk",
  socialLink: (network) => `${network} (åpnes i ny fane)`,
  rating: (stars) => `${stars} av 5 stjerner`,
  openMap: "Åpne i kart",
  mapTitle: (address) => `Kart over ${address}`,
  videoTitle: "Video",
  download: "Last ned",
  viewLarger: "Vis større",
  updated: (time) => `Oppdatert ${time}`,
  form: {
    heading: "Send oss en melding",
    name: "Navn",
    email: "E-post",
    phone: "Telefon",
    message: "Melding",
    optional: "valgfritt",
    honeypot: "La dette feltet stå tomt",
    submit: "Send melding",
    sending: "Sender …",
    sent: "Takk! Vi svarer så snart vi kan.",
    failed: "Meldingen ble ikke sendt. Prøv igjen, eller ta kontakt på telefon eller e-post.",
  },
  booking: {
    closed: "Ring eller send en e-post for å bestille time.",
    preview: "Her velger besøkende tjeneste, ansatt og ledig tid.",
    chooseService: "Velg tjeneste",
    chooseEmployee: "Hos",
    anyone: "Første ledige",
    chooseTime: "Velg tid",
    noTimes: "Ingen ledige tider disse dagene.",
    earlier: "Tidligere",
    later: "Senere",
    loading: "Henter ledige tider …",
    name: "Navn",
    email: "E-post",
    phone: "Telefon",
    comment: "Kommentar",
    optional: "valgfritt",
    honeypot: "Ikke fyll ut dette feltet",
    submit: "Bestill",
    sending: "Bestiller …",
    confirmed: "Timen er bestilt. Du får en bekreftelse på e-post.",
    requested: "Takk! Vi sender en e-post når timen er bekreftet.",
    failed: "Timen ble ikke bestilt. Prøv igjen, eller ta kontakt på telefon eller e-post.",
    slotTaken: "Noen andre rakk å bestille denne tiden. Velg en annen.",
    change: "Endre",
    manageTitle: "Timen din",
    cancel: "Avbestill timen",
    cancelled: "Timen er avbestilt.",
    cannotCancel: "Det er for sent å avbestille på nettet. Ta kontakt på telefon eller e-post.",
    linkInvalid: "Lenken virker ikke lenger.",
    statusConfirmed: "Bekreftet",
    statusRequested: "Venter på bekreftelse",
    statusCancelled: "Avbestilt",
    minutes: "min",
    with: "hos",
  },
  previewIssue: "Denne seksjonen vises ikke på nettstedet før feilene er rettet.",
  previewIssues: (count) => (count === 1 ? "Utkastet har 1 feil" : `Utkastet har ${count} feil`),
  notFound: {
    title: "Fant ikke siden",
    heading: "Vi fant ikke siden",
    text: "Siden kan ha blitt flyttet eller slettet. ",
    home: "Gå til forsiden",
  },
};

const nn: Messages = {
  ...nb,
  skipToContent: "Hopp til innhaldet",
  home: "Framsida",
  mainNavigation: "Hovudmeny",
  footerNavigation: "Lenkjer i botnteksten",
  previous: "Førre",
  openingHours: "Opningstider",
  specialHours: "Avvikande opningstider",
  socialLink: (network) => `${network} (opnar i ny fane)`,
  openMap: "Opne i kart",
  form: {
    ...nb.form,
    heading: "Send oss ei melding",
    name: "Namn",
    optional: "valfritt",
    sent: "Takk! Vi svarar så snart vi kan.",
    failed: "Meldinga vart ikkje send. Prøv igjen, eller ta kontakt på telefon eller e-post.",
  },
  booking: {
    ...nb.booking,
    closed: "Ring eller send ein e-post for å bestille time.",
    preview: "Her vel besøkjande teneste, tilsett og ledig tid.",
    chooseService: "Vel teneste",
    anyone: "Første ledige",
    chooseTime: "Vel tid",
    noTimes: "Ingen ledige tider desse dagane.",
    name: "Namn",
    optional: "valfritt",
    confirmed: "Timen er bestilt. Du får ei stadfesting på e-post.",
    requested: "Takk! Vi sender ein e-post når timen er stadfesta.",
    failed: "Timen vart ikkje bestilt. Prøv igjen, eller ta kontakt på telefon eller e-post.",
    slotTaken: "Nokon andre rakk å bestille denne tida. Vel ei anna.",
    cannotCancel: "Det er for seint å avbestille på nettet. Ta kontakt på telefon eller e-post.",
    linkInvalid: "Lenkja verkar ikkje lenger.",
    statusConfirmed: "Stadfesta",
    statusRequested: "Ventar på stadfesting",
  },
  previewIssue: "Denne seksjonen blir ikkje vist på nettstaden før feila er retta.",
  previewIssues: (count) => (count === 1 ? "Utkastet har 1 feil" : `Utkastet har ${count} feil`),
  notFound: {
    title: "Fann ikkje sida",
    heading: "Vi fann ikkje sida",
    text: "Sida kan ha vorte flytta eller sletta. ",
    home: "Gå til framsida",
  },
};

const en: Messages = {
  skipToContent: "Skip to content",
  home: "Home",
  menu: "Menu",
  mainNavigation: "Main menu",
  footerNavigation: "Footer links",
  close: "Close",
  previous: "Previous",
  next: "Next",
  closed: "Closed",
  today: "Today",
  openingHours: "Opening hours",
  specialHours: "Special opening hours",
  address: "Address",
  phone: "Phone",
  email: "Email",
  followUs: "Follow us",
  language: "Language",
  socialLink: (network) => `${network} (opens in a new tab)`,
  rating: (stars) => `${stars} out of 5 stars`,
  openMap: "Open in maps",
  mapTitle: (address) => `Map of ${address}`,
  videoTitle: "Video",
  download: "Download",
  viewLarger: "View larger",
  updated: (time) => `Updated ${time}`,
  form: {
    heading: "Send us a message",
    name: "Name",
    email: "Email",
    phone: "Phone",
    message: "Message",
    optional: "optional",
    honeypot: "Leave this field empty",
    submit: "Send message",
    sending: "Sending …",
    sent: "Thank you! We will reply as soon as we can.",
    failed: "The message was not sent. Please try again, or contact us by phone or email.",
  },
  booking: {
    closed: "Call or e-mail us to book a time.",
    preview: "Here visitors choose a service, an employee and a free time.",
    chooseService: "Choose a service",
    chooseEmployee: "With",
    anyone: "Anyone free",
    chooseTime: "Choose a time",
    noTimes: "No free times these days.",
    earlier: "Earlier",
    later: "Later",
    loading: "Finding free times …",
    name: "Name",
    email: "E-mail",
    phone: "Phone",
    comment: "Comment",
    optional: "optional",
    honeypot: "Leave this field empty",
    submit: "Book",
    sending: "Booking …",
    confirmed: "You are booked. A confirmation is on its way by e-mail.",
    requested: "Thank you! We will e-mail you once the booking is confirmed.",
    failed: "The booking did not go through. Try again, or call or e-mail us.",
    slotTaken: "Someone else just booked this time. Choose another.",
    change: "Change",
    manageTitle: "Your booking",
    cancel: "Cancel the booking",
    cancelled: "The booking is cancelled.",
    cannotCancel: "It is too late to cancel online. Call or e-mail us.",
    linkInvalid: "This link no longer works.",
    statusConfirmed: "Confirmed",
    statusRequested: "Waiting for confirmation",
    statusCancelled: "Cancelled",
    minutes: "min",
    with: "with",
  },
  previewIssue: "This section is not shown on the site until the problems are fixed.",
  previewIssues: (count) =>
    count === 1 ? "The draft has 1 problem" : `The draft has ${count} problems`,
  notFound: {
    title: "Page not found",
    heading: "We could not find that page",
    text: "It may have been moved or deleted. ",
    home: "Go to the home page",
  },
};

export const messages: Record<SiteLocale, Messages> = { "nb-NO": nb, "nn-NO": nn, "en-GB": en };

/** The interface text in the site's locale. */
export function useMessages(): Messages {
  return messages[useRenderContext().locale];
}
