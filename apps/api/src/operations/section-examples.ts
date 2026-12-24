import type { RichTextDocument, SectionInput, SectionType } from "@forge/schema";

/**
 * One example props object per built-in section type, shown by `getSectionTypes`.
 * `MEDIA_ID` and `PAGE_ID` stand for ids from `importMedia` and `getSite`, and
 * `bookings` for the slug of a data source from `saveDataSource`.
 */

const paragraphs = (...texts: string[]): RichTextDocument => ({
  type: "doc",
  content: texts.map((text) => ({ type: "paragraph", content: [{ type: "text", text }] })),
});

export const sectionExamples: { [K in SectionType]: SectionInput[K] } = {
  header: {
    logo: { mediaId: "MEDIA_ID", alt: "Frisør Bryggen" },
    navigation: [
      { type: "page", pageId: "PAGE_ID", label: "Tjenester" },
      { type: "page", pageId: "PAGE_ID", label: "Om oss" },
      { type: "page", pageId: "PAGE_ID", label: "Kontakt" },
    ],
    action: {
      type: "url",
      href: "https://booking.example.no/frisor-bryggen",
      label: "Bestill time",
    },
  },
  footer: {
    columns: [
      {
        heading: "Salongen",
        links: [
          { type: "page", pageId: "PAGE_ID", label: "Tjenester" },
          { type: "page", pageId: "PAGE_ID", label: "Om oss" },
        ],
      },
    ],
    note: "© 2026 Frisør Bryggen AS",
    showBusinessDetails: true,
    showSocialLinks: true,
  },
  hero: {
    eyebrow: "Frisør i Bergen sentrum",
    heading: "Klipp, farge og styling med god tid",
    subheading: "Vi tar oss tid til å høre hva du ønsker, og gir råd som passer håret ditt.",
    image: { mediaId: "MEDIA_ID", alt: "Frisør som klipper en kunde i en lys salong" },
    primaryAction: {
      type: "url",
      href: "https://booking.example.no/frisor-bryggen",
      label: "Bestill time",
    },
    secondaryAction: { type: "page", pageId: "PAGE_ID", label: "Se priser" },
  },
  text: {
    heading: "Om salongen",
    body: paragraphs(
      "Frisør Bryggen åpnet i 2009 og har tre frisører med lang erfaring.",
      "Vi bruker produkter uten parfyme og tilbyr gratis konsultasjon før farging.",
    ),
    image: { mediaId: "MEDIA_ID", alt: "Salongen sett fra inngangen" },
  },
  services: {
    heading: "Tjenester",
    intro: "Alle priser inkluderer vask og føn.",
    items: [
      { title: "Dameklipp", description: "Klipp tilpasset hårtype og ønsker.", price: "kr 650" },
      { title: "Herreklipp", description: "Maskin eller saks, med konturer.", price: "kr 450" },
      { title: "Farge", description: "Helfarge eller striper.", price: "fra kr 1 200" },
    ],
  },
  gallery: {
    heading: "Fra salongen",
    images: [
      { image: { mediaId: "MEDIA_ID", alt: "Kort bob med lugg" }, caption: "Kort bob" },
      { image: { mediaId: "MEDIA_ID", alt: "Langt hår med balayage i kobbertoner" } },
    ],
  },
  testimonials: {
    heading: "Det sier kundene",
    items: [
      {
        quote: "Endelig en frisør som lytter. Jeg har aldri vært så fornøyd med håret.",
        author: "Kari N.",
        role: "Google-anmeldelse",
        rating: 5,
      },
    ],
  },
  reviews: { heading: "Kundene om oss", count: 6 },
  team: {
    heading: "Frisørene",
    members: [
      {
        name: "Lene Haugland",
        role: "Daglig leder og frisørmester",
        bio: "Har klippet i Bergen i 20 år og elsker krevende fargejobber.",
        image: { mediaId: "MEDIA_ID", alt: "Portrett av Lene Haugland" },
        email: "lene@frisorbryggen.no",
      },
    ],
  },
  priceList: {
    heading: "Priser",
    categories: [
      {
        name: "Klipp",
        items: [
          { name: "Dameklipp", price: "kr 650" },
          { name: "Barneklipp", description: "Under 12 år", price: "kr 350" },
        ],
      },
      { name: "Farge", items: [{ name: "Striper, halvt hode", price: "fra kr 1 100" }] },
    ],
    footnote: "Avbestilling senere enn 24 timer før timen belastes med 50 %.",
  },
  openingHours: {
    heading: "Åpningstider",
    rows: [
      { days: "Mandag–fredag", hours: "09:00–18:00" },
      { days: "Lørdag", hours: "10:00–15:00" },
    ],
    showExceptions: true,
  },
  contact: {
    heading: "Kontakt oss",
    intro: "Ring, send e-post eller stikk innom.",
    phone: "+47 55 30 12 34",
    email: "post@frisorbryggen.no",
    showOpeningHours: true,
  },
  booking: {
    heading: "Bestill time",
    intro: "Velg behandling, frisør og en ledig tid. Du får bekreftelsen på e-post.",
    phoneInput: "required",
    commentInput: "optional",
  },
  map: { heading: "Her finner du oss", address: "Bryggen 5, 5003 Bergen", zoom: 16 },
  video: {
    heading: "Bli kjent med oss",
    url: "https://www.youtube.com/watch?v=VIDEO_ID",
    caption: "En dag i salongen",
  },
  callToAction: {
    heading: "Klar for nytt hår?",
    text: "Bestill time på nett, eller ring oss.",
    primaryAction: {
      type: "url",
      href: "https://booking.example.no/frisor-bryggen",
      label: "Bestill time",
    },
    secondaryAction: { type: "url", href: "tel:+4755301234", label: "Ring +47 55 30 12 34" },
  },
  faq: {
    heading: "Spørsmål og svar",
    items: [
      {
        question: "Må jeg bestille time?",
        answer: paragraphs("Vi anbefaler det, men tar imot drop-in når vi har ledig."),
      },
    ],
  },
  logos: {
    heading: "Produktene vi bruker",
    logos: [{ image: { mediaId: "MEDIA_ID", alt: "Logo for Davines" }, name: "Davines" }],
  },
  keyFigures: {
    heading: "Akkurat nå",
    items: [
      { label: "Ledige timer i dag", value: { source: "bookings", path: "available_today" } },
      {
        label: "Ventetid på telefon",
        value: { source: "bookings", path: "phone_wait_seconds" },
        divideBy: 60,
        decimals: 0,
        suffix: "min",
      },
      {
        label: "Neste ledige time",
        value: { source: "bookings", path: "next_available" },
        format: "dateTime",
      },
    ],
  },
  downloads: {
    heading: "Prisliste",
    files: [
      { file: { mediaId: "MEDIA_ID" }, title: "Prisliste 2026 (PDF)", description: "Alle priser." },
    ],
  },
};
