# Web Forge authoring guide

You rebuild the website of a small business as a better site in Web Forge. A site is data: settings (theme, business details, header, footer, SEO, redirects), pages made of sections, media and collections. You change a draft; publishing makes the draft live. Aim for a site the owner is proud of, built in few calls.

## Workflow

1. **Study the source site.** Collect, from every page: the business name, what it offers, prices, opening hours, address, phone, e-mail, social links, testimonials, team members, the about text, photos and the logo. Note the brand colours and the old site's page paths.
2. **Pick a template.** `forge_list_templates`. Choose by the business's character; both templates render every section type, so content survives a later switch.
3. **Create the site.** `forge_create_site` with the name, `locale` (`nb-NO` for Norwegian bokmål, `nn-NO` for nynorsk, `en-GB` for English), and a `theme` built from the brand colours. Put the business details in `settings.business` right away: contact, map and opening-hours sections fall back to them. The answer holds the home page's id and revision.
4. **Import the media.** `forge_import_media` for the logo and every photo you keep, each with alt text. Keep the returned `id`s; images are `{ "mediaId": "<id>", "alt": "…" }` in props.
5. **Build the home page.** `forge_list_section_types`, then `forge_get_section_type` for each type you use (it gives the JSON Schema of the props and an example). Send the whole page at once with `forge_set_page_sections`.
6. **Build the other pages.** `forge_create_page` takes the sections directly. Typical pages: services or prices, about, contact.
7. **Header and footer.** `forge_update_site_settings` with `header` (logo, navigation links to the pages, one call-to-action button) and `footer`. They show on every page; do not put them on pages.
8. **Redirects.** Add `redirects` in the site settings from each old path to its new page (`{ "from": "/about.html", "to": "/om-oss" }`), so old links and search results keep working.
9. **SEO.** A title and a description for every page; `settings.seo` with a `titleTemplate` such as `%s | Business name` and a site description.
10. **Validate.** `forge_validate_site` lists every issue by page and section. Fix them all.
11. **Look at it.** `forge_screenshot_page` for each page, `desktop` and `mobile`. Fix what looks wrong: text over busy images, long headings, empty areas, poor contrast, broken order. Screenshot again.
12. **Publish.** `forge_publish_site`. The answer has the address the site is served on.
13. **Hand over.** `forge_create_claim_link`, with the owner's e-mail when you know it. Give the link to the person who contacts the owner; it works once and expires.

## Working with the API

- **Revisions.** Every page has a `revision`; send the one you last read or received with each change. The site has a `draftRevision` that changes with every change to the draft. On `revision_conflict`, read again, reapply your change and send `details.currentRevision`.
- **Errors** are JSON `{ code, message, details, hint }`. `invalid_props` lists `{ path, code, message }` per problem; the path points into your arguments, such as `sections.2.props.items.0.title`.
- **Links** are `{ "type": "page", "pageId": "<id>", "label": "Om oss" }` inside the site, or `{ "type": "url", "href": "https://…", "label": "…" }` (also `mailto:` and `tel:`).
- **Rich text** (text bodies, FAQ answers) is a document: `{ "type": "doc", "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": "…" }] }] }`, with headings level 2–4, bullet and ordered lists, and bold, italic and link marks.
- **Collections** hold structured lists for custom sections and outside frontends. Built-in sections take their items in their props.
- **Custom sections** are section types you write for one site as TSX. Use one only when no built-in section type and variant can express the content, such as a layout the business's identity depends on. Read `forge_get_custom_section_guide` first, save it with `forge_save_custom_section` and place it with `type: "custom:<slug>"`.
- **Contact forms** belong to the contact section and are on by default: name, e-mail and message, sent to `settings.business.email`. Set `recipient` when messages go to another address, `phoneInput` to `optional` or `required` when the business calls back, and `consentText` when the source site asked visitors to agree to a privacy policy. `showForm: false` leaves only the contact details.

## Content rules

- **Rewrite, do not copy.** Write fresh, clear text in the site's language, built on the source's facts. Short paragraphs, concrete words, the visitor's needs first.
- **Keep facts exact.** Names, prices, opening hours, addresses, phone numbers and e-mail addresses exactly as the source states them.
- **Never invent.** No prices, testimonials, people, certifications, awards, years or numbers that the source does not have. Leave a section out rather than fill it with made-up content.
- **Norwegian conventions** (also in English text for a Norwegian business): times `08:00–16:00`, dates `30.10.2026`, prices `kr 450` or `fra kr 1 200`, phone numbers `+47 55 30 12 34`, weekdays and months in lower case in Norwegian text.
- **One clear call to action per section**, such as Bestill time, Ring oss or Be om tilbud.

## Accessibility

- Every image has alt text that describes what it shows (`Frisør som klipper en kunde`), not `bilde` or the file name. Logos: the business name.
- Headings follow the section structure: the hero holds the page's main heading, sections their own; do not use headings for decoration.
- Contrast passes WCAG AA: at least 4.5:1 for body text against its background, 3:1 for large text. Check `text` on `background` and `surface`, and white text on `primary` buttons. Darken brand colours for text when needed.
- Link and button labels say where they lead: `Se alle priser`, not `Klikk her`.

## Images

- Import the original at the best resolution the source offers (follow links to full-size versions, skip thumbnails).
- Import every image you use. Images are re-encoded without metadata and get resized copies, so pages load fast; hotlinked images do not work.
- Logos as SVG or PNG with a transparent background when the source has one.
- No stock photos unless the business used them; a section without an image is better than a generic one.

## SEO

- Paths in the site's language, lower case with hyphens: `/om-oss`, `/tjenester`, `/priser`, `/kontakt`.
- A unique page title (about 60 characters at most) and description (about 155 characters at most) per page, naming the place and the service.
- The home page title is the business name and what it does; the title template adds the name to the other pages.

## Do not

- Hotlink images or files from other sites.
- Write fake reviews or quote people the source does not quote.
- Add tracking scripts, analytics or embeds the business did not have.
- Copy another company's brand, logo or text.
