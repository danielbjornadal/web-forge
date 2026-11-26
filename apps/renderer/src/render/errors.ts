const texts = {
  400: {
    title: "Skjemaet ble ikke sendt – Form not sent",
    lines: [
      "Skjemaet ble ikke sendt. Last inn siden på nytt og prøv igjen.",
      "The form was not sent. Reload the page and try again.",
    ],
  },
  403: {
    title: "Ikke tillatt – Not allowed",
    lines: ["Dette er ikke tillatt her.", "This is not allowed here."],
  },
  404: {
    title: "Siden finnes ikke – Page not found",
    lines: ["Siden finnes ikke.", "Page not found."],
  },
  410: {
    title: "Nettstedet er lagt ned – Site closed",
    lines: ["Dette nettstedet er lagt ned.", "This site has been closed."],
  },
  413: {
    title: "For mye tekst – Too much text",
    lines: [
      "Skjemaet inneholdt for mye tekst. Gå tilbake, gjør meldingen kortere og prøv igjen.",
      "The form held too much text. Go back, shorten the message and try again.",
    ],
  },
  500: {
    title: "Noe gikk galt – Something went wrong",
    lines: [
      "Noe gikk galt. Prøv igjen om litt.",
      "Something went wrong. Please try again shortly.",
    ],
  },
  503: {
    title: "Ikke tilgjengelig – Unavailable",
    lines: ["Siden er ikke tilgjengelig akkurat nå.", "This page is unavailable right now."],
  },
} as const;

export type ErrorStatus = keyof typeof texts;

/** A plain page for a status, telling nothing about any site. */
export function errorPage(status: ErrorStatus): string {
  const text = texts[status];
  return `<!doctype html>
<html lang="nb">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${text.title}</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;font-family:system-ui,sans-serif;background:#f6f6f4;color:#1b1f24}main{padding:2rem;text-align:center}h1{font-size:3rem;margin:0 0 .5rem}p{margin:.25rem 0}p[lang]{color:#4b5563}</style>
</head>
<body>
<main>
<h1>${status}</h1>
<p>${text.lines[0]}</p>
<p lang="en">${text.lines[1]}</p>
</main>
</body>
</html>
`;
}
