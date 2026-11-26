/*
 * Embed addresses are built from fixed hosts and validated ids, never from the
 * text an author typed, so a section can only frame the hosts the renderer's
 * Content-Security-Policy allows.
 */

const youtubeHosts = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "youtu.be",
  "www.youtube-nocookie.com",
  "youtube-nocookie.com",
]);
const vimeoHosts = new Set(["vimeo.com", "www.vimeo.com", "player.vimeo.com"]);
const youtubeId = /^[A-Za-z0-9_-]{11}$/;
const vimeoId = /^\d{1,12}$/;

/** The embed address of a YouTube or Vimeo video address; undefined for anything else. */
export function videoEmbedUrl(address: string): string | undefined {
  let url: URL;
  try {
    url = new URL(address.trim());
  } catch {
    return undefined;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return undefined;
  const host = url.hostname.toLowerCase();
  const segments = url.pathname.split("/").filter(Boolean);

  if (youtubeHosts.has(host)) {
    let id: string | undefined;
    if (host === "youtu.be") id = segments[0];
    else if (segments[0] === "watch") id = url.searchParams.get("v") ?? undefined;
    else if (segments[0] && ["embed", "shorts", "live", "v"].includes(segments[0]))
      id = segments[1];
    return id && youtubeId.test(id) ? `https://www.youtube-nocookie.com/embed/${id}` : undefined;
  }
  if (vimeoHosts.has(host)) {
    const id = host === "player.vimeo.com" && segments[0] === "video" ? segments[1] : segments[0];
    return id && vimeoId.test(id) ? `https://player.vimeo.com/video/${id}?dnt=1` : undefined;
  }
  return undefined;
}

/**
 * The address of an embedded Google map searching for a postal address. The
 * address is one value of the `pb` parameter, whose fields `!` separates.
 */
export function mapEmbedUrl(address: string, zoom: number): string {
  const z = Math.min(20, Math.max(3, Math.round(zoom)));
  const query = encodeURIComponent(address).replace(/%20/g, "+").replace(/!/g, "%21");
  return `https://www.google.com/maps/embed?origin=mfe&pb=!1m3!2m1!1s${query}!6i${z}`;
}

/** A link that opens the address in OpenStreetMap. */
export function mapLinkUrl(address: string): string {
  return `https://www.openstreetmap.org/search?query=${encodeURIComponent(address)}`;
}
