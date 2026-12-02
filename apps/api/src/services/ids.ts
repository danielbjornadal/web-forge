import { createHash, randomBytes } from "node:crypto";

const alphabet = "0123456789abcdefghijklmnopqrstuvwxyz";

const base32Alphabet = "abcdefghijklmnopqrstuvwxyz234567";

/** Lowercase base32 (RFC 4648 alphabet) without padding. */
export function base32(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of bytes) {
    value = ((value << 8) | byte) & 0xffff;
    bits += 8;
    while (bits >= 5) {
      out += base32Alphabet[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += base32Alphabet[(value << (5 - bits)) & 31];
  return out;
}

const linkTokenPattern = /^[a-z2-7]{52}$/;

/** The token of a claim or invite link: 256 random bits in base32. */
export function newLinkToken(): string {
  return base32(randomBytes(32));
}

/** Hex SHA-256 of a link token, which is all the database holds; null for a malformed token. */
export function hashLinkToken(token: string): string | null {
  if (!linkTokenPattern.test(token)) return null;
  return createHash("sha256").update(token).digest("hex");
}

/** A random id of 12 lowercase letters and digits (62 bits), for sections. */
export function newSectionId(): string {
  const bytes = randomBytes(12);
  let id = "";
  // 252 is the largest multiple of 36 below 256; bytes above it are redrawn to keep the letters uniform.
  for (let i = 0; id.length < 12; i++) {
    const byte = i < bytes.length ? (bytes[i] as number) : (randomBytes(1)[0] as number);
    if (byte < 252) id += alphabet[byte % 36];
  }
  return id;
}

/**
 * Slugs no site may have: a claimed site answers on `<slug>.<sites domain>`, so these
 * names of common services stay free for the domain's own hostnames.
 */
export const builtInReservedSlugs: readonly string[] = [
  "admin",
  "api",
  "app",
  "assets",
  "auth",
  "autoconfig",
  "autodiscover",
  "blog",
  "cdn",
  "customers",
  "dashboard",
  "dev",
  "docs",
  "fallback",
  "forge",
  "ftp",
  "help",
  "imap",
  "login",
  "mail",
  "mcp",
  "mx",
  "ns1",
  "ns2",
  "pop",
  "portal",
  "preview",
  "smtp",
  "sso",
  "staging",
  "static",
  "status",
  "studio",
  "support",
  "test",
  "vpn",
  "webmail",
  "www",
];

/** A slug from a name: Norwegian letters spelled out, accents dropped, other characters as hyphens. */
export function slugify(name: string, maxLength = 50): string {
  const slug = name
    .toLowerCase()
    .replace(/æ/g, "ae")
    .replace(/ø/g, "o")
    .replace(/å/g, "a")
    .replace(/ß/g, "ss")
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, maxLength)
    .replace(/-+$/, "");
  return slug;
}
