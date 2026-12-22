import { describe, expect, it } from "vitest";
import { sanitizeSectionHtml, sanitizeSectionHtmlWithReport } from "./index";

const options = { sectionId: "s1" };

const icon =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="1.25em" height="1.25em" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M20 6 9 17l-5-5"></path><circle cx="12" cy="10" r="3"></circle></svg>';

/** As React writes it, with `srcSet` and `fetchPriority` in camel case. */
const picture =
  '<picture><source type="image/avif" srcSet="/_media/m1/w400.avif 400w, /_media/m1/w800.avif 800w" sizes="100vw"/><img src="/_media/m1/w800.jpeg" alt="" width="800" height="600" loading="lazy" fetchPriority="high" decoding="async"/></picture>';
const pictureSanitized =
  '<picture><source type="image/avif" srcset="/_media/m1/w400.avif 400w, /_media/m1/w800.avif 800w" sizes="100vw" /><img src="/_media/m1/w800.jpeg" alt="" width="800" height="600" loading="lazy" fetchpriority="high" decoding="async" /></picture>';

const cases: Array<[string, string, string]> = [
  ["drops script with its content", "<p>a</p><script>alert(1)</script>", "<p>a</p>"],
  [
    "drops iframe and srcdoc",
    '<iframe srcdoc="<script>alert(1)</script>"></iframe><p>b</p>',
    "<p>b</p>",
  ],
  ["drops on* handlers", '<div onclick="alert(1)" class="x">c</div>', '<div class="x">c</div>'],
  [
    "drops an aria attribute whose name holds more than letters",
    '<a aria-label="b" aria-,onmouseover="alert(1)">c</a>',
    '<a aria-label="b">c</a>',
  ],
  ["drops javascript: href", '<a href="javascript:alert(1)">d</a>', "<a>d</a>"],
  [
    "drops entity-encoded javascript: href",
    '<a href="jav&#x09;ascript:alert(1)">d</a>',
    "<a>d</a>",
  ],
  ["drops protocol-relative href", '<a href="//evil.example">e</a>', "<a>e</a>"],
  ["drops backslash href", '<a href="/\\evil.example">e</a>', "<a>e</a>"],
  [
    "keeps root-relative, https, mailto, tel and fragment hrefs",
    '<a href="/om-oss">f</a><a href="https://example.no/x">g</a><a href="mailto:a@b.no">h</a><a href="tel:+4712345678">i</a><a href="#kontakt">j</a>',
    '<a href="/om-oss">f</a><a href="https://example.no/x">g</a><a href="mailto:a@b.no">h</a><a href="tel:+4712345678">i</a><a href="#s1--kontakt">j</a>',
  ],
  ["drops external img src", '<img src="https://evil.example/x.png" alt="x" />', '<img alt="x" />'],
  ["drops media path traversal", '<img src="/_media/../admin" alt="" />', '<img alt="" />'],
  [
    "drops srcset with an external candidate",
    '<img srcset="/_media/m/w1.png 1w, https://evil.example/x.png 2w" alt="" />',
    '<img alt="" />',
  ],
  [
    "drops style attribute and element",
    '<p style="background:url(x)">k</p><style>p{}</style>',
    "<p>k</p>",
  ],
  [
    "drops h1, form and select, and makes every input a number input",
    '<h1>l</h1><form><input type="password" name="q" /></form><select><option>o</option></select>',
    'l<input type="number" name="q" />',
  ],
  [
    "drops calculator attributes that do not hold their kind of value",
    '<div data-calc data-calc-locale="x"><output data-calc-terms="[1]" data-calc-base="1px" data-calc-decimals="12">o</output></div>',
    "<div data-calc><output>o</output></div>",
  ],
  [
    "keeps the kit's calculator",
    '<div data-calc="" data-calc-locale="en-GB"><label class="block">ADA<input type="number" name="ada" value="1000" step="any" inputMode="decimal" data-calc-input=""/></label><output data-calc-terms="{&quot;ada&quot;:1.5}" data-calc-base="0" data-calc-decimals="0" aria-live="polite">1,500</output></div>',
    '<div data-calc data-calc-locale="en-GB"><label class="block">ADA<input type="number" name="ada" value="1000" step="any" inputmode="decimal" data-calc-input /></label><output data-calc-terms="{&quot;ada&quot;:1.5}" data-calc-base="0" data-calc-decimals="0" aria-live="polite">1,500</output></div>',
  ],
  [
    "drops svg use, foreignObject and xlink:href",
    '<svg viewBox="0 0 1 1"><use xlink:href="#x"></use><foreignObject><p>m</p></foreignObject><path d="M0 0" fill="url(#g)"></path></svg>',
    '<svg viewBox="0 0 1 1"><path d="M0 0"></path></svg>',
  ],
  [
    "drops svg image and animate",
    '<svg><image href="https://evil.example/x.png"></image><animate attributeName="href" to="javascript:alert(1)"></animate></svg>',
    "<svg></svg>",
  ],
  [
    "target=_blank gets rel",
    '<a href="https://example.no" target="_blank" rel="opener">n</a>',
    '<a href="https://example.no" target="_blank" rel="noopener noreferrer">n</a>',
  ],
  [
    "other targets are dropped",
    '<a href="/x" target="top" rel="opener">o</a>',
    '<a href="/x">o</a>',
  ],
  [
    "button is always type=button",
    '<button type="submit" formaction="https://evil.example">p</button>',
    '<button type="button">p</button>',
  ],
  ["keeps the kit's icon", icon, icon],
  ["keeps the kit's picture", picture, pictureSanitized],
  [
    "keeps data-field and drops data-section-id and other data attributes",
    '<div data-section-id="other"><h2 data-field="title" data-x="1">q</h2></div>',
    '<div><h2 data-field="title">q</h2></div>',
  ],
  [
    "namespaces ids, fragment links and ARIA references with the section id",
    '<h2 id="title">r</h2><div aria-labelledby="title  more" aria-describedby="s1--d" role="region"><a href="#main">s</a><a href="#">t</a></div>',
    '<h2 id="s1--title">r</h2><div aria-labelledby="s1--title s1--more" aria-describedby="s1--d" role="region"><a href="#s1--main">s</a><a href="#">t</a></div>',
  ],
];

describe("sanitizeSectionHtml", () => {
  it.each(cases)("%s", (_name, input, expected) => {
    const once = sanitizeSectionHtml(input, options);
    expect(once).toBe(expected);
    expect(sanitizeSectionHtml(once, options)).toBe(once);
  });

  it("reports what it removed", () => {
    const { removed } = sanitizeSectionHtmlWithReport(
      '<h1 onclick="x">a</h1><p style="color:red">b</p><script></script>',
      options,
    );
    expect(removed).toEqual(["<h1>", "style on <p>", "<script>"]);
  });
});
