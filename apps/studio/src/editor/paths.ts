const letters: Record<string, string> = { æ: "ae", ø: "o", å: "a", ß: "ss" };

/** A page path from a title: lowercase, æ → ae, ø → o, å → a, other accents dropped, hyphens between words. */
export function pathFromTitle(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[æøåß]/g, (ch) => letters[ch] ?? ch)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/, "");
  return slug ? `/${slug}` : "";
}
