import type {
  BuiltInSection,
  Page,
  RichTextParagraph,
  SiteDocument,
  SiteSettings,
} from "@forge/schema";

/** Content of the demo site: a bakery in Bergen. Page ids are filled in by the seed. */

const paragraph = (text: string): RichTextParagraph => ({
  type: "paragraph",
  content: [{ type: "text", text }],
});

export function demoSettings(ids: { home: string; about: string }): SiteSettings {
  return {
    name: "Bakeriet Nordnes",
    templateId: "classic",
    locale: "nb-NO",
    theme: {
      colours: {
        primary: "#7a3e1d",
        secondary: "#2f5d50",
        accent: "#e3a72f",
        background: "#fffaf3",
        surface: "#f3e9dc",
        text: "#2b211b",
        muted: "#6f625a",
      },
      fonts: { heading: "Fraunces", body: "Work Sans" },
      radius: "medium",
      spacing: "normal",
    },
    business: {
      name: "Bakeriet Nordnes",
      address: { street: "Nordnesgaten 12", postalCode: "5005", city: "Bergen", country: "NO" },
      phone: "+47 55 30 12 34",
      email: "hei@bakerietnordnes.no",
      openingHours: {
        weekly: {
          monday: [{ opens: "07:00", closes: "17:00" }],
          tuesday: [{ opens: "07:00", closes: "17:00" }],
          wednesday: [{ opens: "07:00", closes: "17:00" }],
          thursday: [{ opens: "07:00", closes: "18:00" }],
          friday: [{ opens: "07:00", closes: "18:00" }],
          saturday: [{ opens: "08:00", closes: "16:00" }],
          sunday: [],
        },
        exceptions: [
          {
            date: "2026-12-24",
            intervals: [{ opens: "07:00", closes: "12:00" }],
            note: "Julaften",
          },
          { date: "2026-12-25", intervals: [], note: "1. juledag" },
          { date: "2026-12-26", intervals: [], note: "2. juledag" },
          { date: "2027-01-01", intervals: [], note: "1. nyttårsdag" },
        ],
      },
      socialLinks: [
        { network: "instagram", url: "https://www.instagram.com/bakerietnordnes" },
        { network: "facebook", url: "https://www.facebook.com/bakerietnordnes" },
      ],
    },
    seo: {
      titleTemplate: "%s | Bakeriet Nordnes",
      description:
        "Håndverksbakeri på Nordnes i Bergen med surdeigsbrød, skillingsboller, kaker på bestilling og god kaffe.",
    },
    redirects: [
      { from: "/about", to: "/om-oss", permanent: true },
      { from: "/om.html", to: "/om-oss", permanent: true },
    ],
    header: {
      id: "site-header",
      type: "header",
      variant: "simple",
      props: {
        siteTitle: "Bakeriet Nordnes",
        navigation: [
          { type: "page", pageId: ids.home, label: "Hjem" },
          { type: "page", pageId: ids.about, label: "Om oss" },
        ],
        action: { type: "url", href: "mailto:hei@bakerietnordnes.no", label: "Bestill kake" },
      },
    },
    footer: {
      id: "site-footer",
      type: "footer",
      variant: "columns",
      props: {
        columns: [
          {
            heading: "Bakeriet",
            links: [
              { type: "page", pageId: ids.home, label: "Hjem" },
              { type: "page", pageId: ids.about, label: "Om oss" },
            ],
          },
          {
            heading: "Bestilling",
            links: [
              { type: "url", href: "mailto:hei@bakerietnordnes.no", label: "Bestill kake" },
              { type: "url", href: "tel:+4755301234", label: "Ring oss" },
            ],
          },
        ],
        note: "© 2026 Bakeriet Nordnes",
        showBusinessDetails: true,
        showSocialLinks: true,
      },
    },
  };
}

type PageContent = Omit<Page, "id" | "sections"> & { sections: BuiltInSection[] };

export function demoPages(ids: { home: string; about: string }): {
  home: PageContent;
  about: PageContent;
} {
  return {
    home: {
      path: "/",
      title: "Hjem",
      description: "Surdeigsbrød og skillingsboller bakt hver morgen på Nordnes i Bergen.",
      sections: [
        {
          id: "home-hero",
          type: "hero",
          variant: "split",
          props: {
            eyebrow: "Håndverksbakeri på Nordnes siden 1998",
            heading: "Surdeigsbrød, skillingsboller og kaffe – bakt hver morgen",
            subheading:
              "Vi baker med norsk mel, lang hevetid og mye smør. Kom innom for frokost, eller bestill kake til neste feiring.",
            primaryAction: { type: "page", pageId: ids.about, label: "Bli kjent med oss" },
            secondaryAction: { type: "url", href: "tel:+47 55 30 12 34", label: "Ring oss" },
          },
        },
        {
          id: "home-services",
          type: "services",
          variant: "cards",
          props: {
            heading: "Fra ovnen vår",
            intro:
              "Alt bakes på stedet, fra den første surdeigen klokka fire til de siste bollene på ettermiddagen.",
            items: [
              {
                title: "Surdeigsbrød",
                description:
                  "Grovt, lyst og med rug. Hevet i 24 timer for sprø skorpe og god smak.",
                price: "fra kr 69",
              },
              {
                title: "Skillingsboller",
                description: "Bergens egen kanelbolle, rullet for hånd og drysset med sukker.",
                price: "kr 38",
              },
              {
                title: "Kaker på bestilling",
                description:
                  "Bløtkaker, sjokoladekaker og kransekake til bursdag, bryllup og konfirmasjon.",
                price: "fra kr 450",
              },
              {
                title: "Møtemat og catering",
                description:
                  "Rundstykker, påsmurt og søtt til møter og selskap. Vi leverer i sentrum.",
                price: "Be om tilbud",
              },
            ],
          },
        },
        {
          id: "home-testimonials",
          type: "testimonials",
          variant: "cards",
          props: {
            heading: "Det sier kundene",
            items: [
              {
                quote:
                  "Byens beste skillingsboller, og kaffen er like god. Vi går innom hver lørdag.",
                author: "Ingrid H.",
                role: "Nordnes",
                rating: 5,
              },
              {
                quote:
                  "Kransekaken til bryllupet vårt var vakker og smakte fantastisk. Tusen takk!",
                author: "Martin og Sara",
                role: "Sandviken",
                rating: 5,
              },
              {
                quote:
                  "Surdeigsbrødet holder seg i flere dager. Endelig et bakeri som tar seg tid.",
                author: "Kjell A.",
                role: "Møhlenpris",
                rating: 4,
              },
            ],
          },
        },
        {
          id: "home-hours",
          type: "openingHours",
          variant: "table",
          props: {
            heading: "Åpningstider",
            note: "Ferske boller fra klokka sju. På lørdager går skillingsbollene ofte tomt før lunsj.",
          },
        },
        {
          id: "home-contact",
          type: "contact",
          variant: "split",
          props: {
            heading: "Kom innom",
            intro:
              "Du finner oss midt på Nordnes, fem minutters gange fra Torget. Bestill kake på telefon eller e-post.",
            showOpeningHours: false,
          },
        },
      ],
    },
    about: {
      path: "/om-oss",
      title: "Om oss",
      description: "Historien om Bakeriet Nordnes og menneskene som baker brødet ditt.",
      sections: [
        {
          id: "about-story",
          type: "text",
          variant: "standard",
          props: {
            heading: "Et nabolagsbakeri i over 25 år",
            body: {
              type: "doc",
              content: [
                paragraph(
                  "Bakeriet Nordnes åpnet i 1998 i et gammelt trehus i Nordnesgaten. Ovnen er byttet ut to ganger siden, men oppskriftene på skillingsbollene er de samme.",
                ),
                paragraph(
                  "Vi tror på enkle råvarer og god tid. Derfor baker vi alt selv, hver dag, og kaster ingenting: det som blir igjen på kvelden gir vi til Kirkens Bymisjon.",
                ),
                {
                  type: "heading",
                  attrs: { level: 3 },
                  content: [{ type: "text", text: "Dette er viktig for oss" }],
                },
                {
                  type: "bulletList",
                  content: [
                    { type: "listItem", content: [paragraph("Norsk mel fra lokale møller")] },
                    { type: "listItem", content: [paragraph("Surdeig og lang hevetid")] },
                    { type: "listItem", content: [paragraph("Ingen tilsetningsstoffer")] },
                  ],
                },
                {
                  type: "paragraph",
                  content: [
                    { type: "text", text: "Vil du vite mer, er du velkommen til å " },
                    {
                      type: "text",
                      text: "ta kontakt",
                      marks: [{ type: "link", attrs: { type: "page", pageId: ids.home } }],
                    },
                    { type: "text", text: "." },
                  ],
                },
              ],
            },
          },
        },
        {
          id: "about-team",
          type: "team",
          variant: "grid",
          props: {
            heading: "Menneskene bak disken",
            members: [
              {
                name: "Kari Solheim",
                role: "Baker og daglig leder",
                bio: "Startet bakeriet sammen med faren sin og står fortsatt ved ovnen hver morgen.",
              },
              {
                name: "Jonas Vik",
                role: "Konditor",
                bio: "Lager kakene til bryllup og bursdager, og har vunnet NM i kransekake.",
              },
              {
                name: "Amina Haddad",
                role: "Barista",
                bio: "Brenner kaffen sammen med et lite brenneri i Bergen og passer på at koppen alltid er varm.",
              },
            ],
          },
        },
        {
          id: "about-faq",
          type: "faq",
          variant: "accordion",
          props: {
            heading: "Spørsmål og svar",
            items: [
              {
                question: "Hvor lenge før må jeg bestille kake?",
                answer: {
                  type: "doc",
                  content: [
                    paragraph(
                      "Helst en uke før. Til bryllup og konfirmasjon anbefaler vi å bestille tre uker i forveien.",
                    ),
                  ],
                },
              },
              {
                question: "Har dere glutenfritt?",
                answer: {
                  type: "doc",
                  content: [
                    paragraph(
                      "Vi baker med vanlig mel i samme lokale og kan derfor ikke garantere at noe er helt glutenfritt.",
                    ),
                  ],
                },
              },
            ],
          },
        },
        {
          id: "about-cta",
          type: "callToAction",
          variant: "banner",
          props: {
            heading: "Skal du feire noe?",
            text: "Fortell oss hva du ønsker deg, så lager vi kaken.",
            primaryAction: {
              type: "url",
              href: "mailto:hei@bakerietnordnes.no",
              label: "Bestill kake",
            },
            secondaryAction: { type: "url", href: "tel:+4755301234", label: "Ring 55 30 12 34" },
          },
        },
        {
          id: "about-map",
          type: "map",
          variant: "contained",
          props: { heading: "Finn fram" },
        },
      ],
    },
  };
}

/** The demo site's document, as the seed validates it and publishes it. */
export function demoDocument(ids: { home: string; about: string }): SiteDocument {
  const content = demoPages(ids);
  return {
    site: demoSettings(ids),
    pages: [
      { id: ids.home, ...content.home },
      { id: ids.about, ...content.about },
    ],
    collections: [],
    items: [],
    media: [],
    customSections: [],
  };
}
