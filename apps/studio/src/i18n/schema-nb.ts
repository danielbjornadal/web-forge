/**
 * Norwegian for the English labels, help texts and descriptions of the built-in section
 * types and their fields in `@forge/schema`, keyed by the English text. Text without an
 * entry (such as a custom section's labels) is shown as written.
 */
export const schemaNb: Record<string, string> = {
  // Section types
  Header: "Topptekst",
  Footer: "Bunntekst",
  Hero: "Toppbanner",
  Text: "Tekst",
  Services: "Tjenester",
  Gallery: "Bildegalleri",
  Testimonials: "Kundeomtaler",
  Team: "Team",
  "Price list": "Prisliste",
  "Opening hours": "Åpningstider",
  Contact: "Kontakt",
  Map: "Kart",
  Video: "Video",
  "Call to action": "Oppfordring",
  FAQ: "Spørsmål og svar",
  Logos: "Logoer",
  Downloads: "Nedlastinger",

  // Fields
  Logo: "Logo",
  "Site title": "Nettstedsnavn",
  Navigation: "Meny",
  "Menu item": "Menypunkt",
  Button: "Knapp",
  "Link columns": "Lenkekolonner",
  Column: "Kolonne",
  Heading: "Overskrift",
  Links: "Lenker",
  Link: "Lenke",
  "Closing note": "Avslutningstekst",
  "Show business details": "Vis firmaopplysninger",
  "Show social links": "Vis sosiale medier",
  Eyebrow: "Overlinje",
  Subheading: "Undertittel",
  Image: "Bilde",
  "Primary button": "Hovedknapp",
  "Secondary button": "Ekstra knapp",
  Introduction: "Innledning",
  Service: "Tjeneste",
  Title: "Tittel",
  Description: "Beskrivelse",
  Price: "Pris",
  Photos: "Bilder",
  Photo: "Bilde",
  Caption: "Bildetekst",
  Testimonial: "Omtale",
  Quote: "Sitat",
  Name: "Navn",
  "Role or place": "Rolle eller sted",
  Rating: "Vurdering",
  People: "Personer",
  Person: "Person",
  Role: "Rolle",
  Bio: "Om personen",
  "E-mail": "E-post",
  Phone: "Telefon",
  Categories: "Kategorier",
  Category: "Kategori",
  Items: "Punkter",
  Item: "Punkt",
  Footnote: "Fotnote",
  Hours: "Tider",
  Row: "Rad",
  Days: "Dager",
  "Show exceptions": "Vis avvik",
  Note: "Merknad",
  Address: "Adresse",
  "Show opening hours": "Vis åpningstider",
  Zoom: "Zoom",
  "Video address": "Videoadresse",
  Questions: "Spørsmål",
  Question: "Spørsmål",
  Answer: "Svar",
  Files: "Filer",
  File: "Fil",

  // Help texts
  "Shown when there is no logo. Falls back to the site name.":
    "Vises når det ikke er noen logo. Ellers brukes nettstedets navn.",
  "Highlighted link at the end of the navigation, such as Book now.":
    "Uthevet lenke sist i menyen, for eksempel Bestill nå.",
  "For example © 2026 Business name.": "For eksempel © 2026 Firmanavn.",
  "Address, phone and e-mail from the site's business details.":
    "Adresse, telefon og e-post fra firmaopplysningene.",
  "Short line above the heading.": "Kort linje over overskriften.",
  "Free text, such as fra kr 450.": "Fritekst, for eksempel fra kr 450.",
  "Leave empty to show the opening hours from the site's business details.":
    "La stå tomt for å vise åpningstidene fra firmaopplysningene.",
  "Holidays and other dates with special hours from the business details.":
    "Helligdager og andre datoer med egne tider fra firmaopplysningene.",
  "Leave empty to use the address from the business details.":
    "La stå tomt for å bruke adressen fra firmaopplysningene.",
  "Leave empty to use the business phone.": "La stå tomt for å bruke firmaets telefon.",
  "Leave empty to use the business e-mail.": "La stå tomt for å bruke firmaets e-post.",
  "A YouTube or Vimeo address.": "En adresse fra YouTube eller Vimeo.",

  // Section type descriptions
  "Site header shown on every page: logo or site name, main navigation and an optional call-to-action button.":
    "Toppen av hver side: logo eller navn, menyen og en valgfri knapp.",
  "Site footer shown on every page: business details, social links, link columns and a closing note.":
    "Bunnen av hver side: firmaopplysninger, sosiale medier, lenker og en avslutningstekst.",
  "Large opening section at the top of a page with a headline, a short pitch, an image and up to two buttons.":
    "Stor åpning øverst på siden med overskrift, kort tekst, bilde og opptil to knapper.",
  "Formatted body text with an optional heading and image, for introductions, stories and policies.":
    "Formatert tekst med valgfri overskrift og bilde, for presentasjoner, historier og vilkår.",
  "What the business offers: a list of services or products, each with a title, description, image and price.":
    "Det firmaet tilbyr: tjenester eller produkter med tittel, beskrivelse, bilde og pris.",
  "A set of photos with optional captions, opened large in a lightbox.":
    "Bilder med valgfri bildetekst som åpnes i stort format.",
  "Quotes from happy customers with their name, role and an optional star rating.":
    "Sitater fra fornøyde kunder med navn, rolle og valgfri vurdering.",
  "The people behind the business, each with photo, name, role, a short bio and contact details.":
    "Menneskene bak firmaet med bilde, navn, rolle, kort omtale og kontaktinfo.",
  "Prices grouped in categories, such as a menu, treatments or hourly rates; prices are free text.":
    "Priser i kategorier, som en meny, behandlinger eller timepriser.",
  "Opening hours by weekday plus upcoming exceptions; uses the site's business hours unless rows are given.":
    "Åpningstider per ukedag og kommende avvik, hentet fra firmaopplysningene.",
  "How to reach the business: address, phone and e-mail, falling back to the site's business details.":
    "Hvordan man når firmaet: adresse, telefon og e-post.",
  "An embedded map pointing to an address, by default the site's business address.":
    "Et kart som viser en adresse, som standard firmaets adresse.",
  "An embedded YouTube or Vimeo video with an optional heading and caption.":
    "En video fra YouTube eller Vimeo med valgfri overskrift og tekst.",
  "A short, prominent prompt with one or two buttons, such as Book a table or Ask for a quote.":
    "En kort, tydelig oppfordring med én eller to knapper, som Bestill bord.",
  "Frequently asked questions with formatted answers.": "Vanlige spørsmål med svar.",
  "Logos of customers, partners, certifications or suppliers, optionally linked.":
    "Logoer til kunder, partnere, sertifiseringer eller leverandører.",
  "Files visitors can download, such as menus, brochures, price lists or forms.":
    "Filer besøkende kan laste ned, som menyer, brosjyrer eller skjemaer.",

  // Variants
  Simple: "Enkel",
  Centered: "Sentrert",
  Columns: "Kolonner",
  Split: "Delt",
  "Image background": "Bilde i bakgrunnen",
  Standard: "Standard",
  "Image left": "Bilde til venstre",
  "Image right": "Bilde til høyre",
  Cards: "Kort",
  List: "Liste",
  Grid: "Rutenett",
  Masonry: "Mur",
  Carousel: "Karusell",
  Table: "Tabell",
  Compact: "Kompakt",
  Contained: "Innenfor siden",
  "Full width": "Full bredde",
  Banner: "Bånd",
  Card: "Kort",
  Accordion: "Trekkspill",
  "Logo left, navigation right.": "Logo til venstre, meny til høyre.",
  "Logo centred above the navigation.": "Logo midt over menyen.",
  "One centred block.": "Én sentrert blokk.",
  "Business details and link columns side by side.":
    "Firmaopplysninger og lenkekolonner side om side.",
  "Centred text, image below or none.": "Sentrert tekst, bilde under eller ingen.",
  "Text on one side, image on the other.": "Tekst på én side, bilde på den andre.",
  "Text over a full-width background image.": "Tekst over et bakgrunnsbilde i full bredde.",
  "A single readable column.": "Én lettlest kolonne.",
  "Image on the left, text on the right.": "Bilde til venstre, tekst til høyre.",
  "Text on the left, image on the right.": "Tekst til venstre, bilde til høyre.",
  "A grid of cards.": "Kort i rutenett.",
  "Rows with the image beside the text.": "Rader med bildet ved siden av teksten.",
  "Even grid of square crops.": "Jevnt rutenett med kvadratiske bilder.",
  "Columns that keep each photo's proportions.": "Kolonner som beholder bildenes proporsjoner.",
  "One photo at a time with arrows.": "Ett bilde om gangen med piler.",
  "Quotes side by side.": "Sitater side om side.",
  "One quote at a time.": "Ett sitat om gangen.",
  "Portrait cards in a grid.": "Portrettkort i rutenett.",
  "Rows with the photo beside the bio.": "Rader med bildet ved siden av omtalen.",
  "Categories in columns.": "Kategorier i kolonner.",
  "One column, categories one after another.": "Én kolonne, kategoriene etter hverandre.",
  "One row per weekday.": "Én rad per ukedag.",
  "Days with equal hours grouped on one line.": "Dager med like tider samlet på én linje.",
  "Contact details beside the text.": "Kontaktinfo ved siden av teksten.",
  "Everything centred in one column.": "Alt sentrert i én kolonne.",
  "Map inside the page width.": "Kart innenfor sidebredden.",
  "Map across the whole window.": "Kart over hele vinduet.",
  "Video inside the page width.": "Video innenfor sidebredden.",
  "Video across the whole window.": "Video over hele vinduet.",
  "Full-width coloured band.": "Farget bånd i full bredde.",
  "A highlighted card inside the page width.": "Et uthevet kort innenfor sidebredden.",
  "Answers open when a question is clicked.": "Svaret åpnes når man klikker på spørsmålet.",
  "All answers visible.": "Alle svar vises.",
  "A single row that wraps.": "Én rad som brytes.",
  "An even grid.": "Et jevnt rutenett.",
  "One file per row.": "Én fil per rad.",
  "Files as cards in a grid.": "Filer som kort i rutenett.",
};
