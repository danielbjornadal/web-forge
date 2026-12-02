import { randomBytes } from "node:crypto";

const alphabet = "abcdefghijklmnopqrstuvwxyz234567";

/** Lowercase base32 (RFC 4648 alphabet, no padding), safe in a hostname label. */
function base32(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += alphabet[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += alphabet[(value << (5 - bits)) & 31];
  return out;
}

/** A 40-bit random token for the hostname of a site nobody has claimed: 8 lowercase characters. */
export function newPreviewToken(): string {
  return base32(randomBytes(5));
}

/** The first label of the hostname a site nobody has claimed answers on: `<slug>-<preview token>`. */
export function previewHostLabel(site: { slug: string; previewToken: string }): string {
  return `${site.slug}-${site.previewToken}`;
}

/** A 160-bit random token a customer publishes in DNS to prove a domain is theirs: 32 lowercase characters. */
export function newVerificationToken(): string {
  return base32(randomBytes(20));
}
