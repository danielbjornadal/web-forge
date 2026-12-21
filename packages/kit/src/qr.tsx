import { encode } from "uqr";

export type QrCodeProps = {
  /** The text the code holds, such as an address or a short value. */
  value: string;
  /** Accessible name, as the SVG's title: what the code holds or what scanning it does. */
  label: string;
  /** Sizes the code, such as `h-40 w-40`; it is square. */
  className?: string;
};

/** Dark modules of `value` row by row, with a four-module quiet zone; undefined when it cannot be encoded. */
function qrModules(value: string): boolean[][] | undefined {
  if (value === "") return undefined;
  try {
    return encode(value, { ecc: "M", border: 4 }).data;
  } catch {
    return undefined;
  }
}

/** One closed path per horizontal run of dark modules. */
function modulePath(modules: boolean[][]): string {
  const parts: string[] = [];
  modules.forEach((row, y) => {
    let x = 0;
    while (x < row.length) {
      if (!row[x]) {
        x += 1;
        continue;
      }
      const start = x;
      while (x < row.length && row[x]) x += 1;
      const run = x - start;
      parts.push(`M${start} ${y}h${run}v1h-${run}z`);
    }
  });
  return parts.join("");
}

/**
 * A QR code of `value` as inline SVG: black on white whatever the theme, so
 * phone cameras read it, with error correction level M. Renders nothing for an
 * empty value or one too long for a QR code.
 */
export function QrCode({ value, label, className }: QrCodeProps) {
  const modules = qrModules(value);
  if (!modules) return null;
  const size = modules.length;
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={`0 0 ${size} ${size}`}
      role="img"
      className={className}
      focusable="false"
    >
      <title>{label}</title>
      <rect width={size} height={size} fill="#ffffff" />
      <path d={modulePath(modules)} fill="#000000" />
    </svg>
  );
}
