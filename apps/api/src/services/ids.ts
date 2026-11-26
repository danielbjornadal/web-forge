import { randomBytes } from "node:crypto";

const alphabet = "0123456789abcdefghijklmnopqrstuvwxyz";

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
