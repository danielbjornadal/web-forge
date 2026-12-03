type Shape =
  | { path: string }
  | { circle: [cx: number, cy: number, r: number] }
  | { rect: [x: number, y: number, width: number, height: number, radius: number] };

const icons = {
  phone: [
    {
      path: "M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2z",
    },
  ],
  mail: [{ rect: [2, 4, 20, 16, 2] }, { path: "m22 7-9 5.7a2 2 0 0 1-2 0L2 7" }],
  "map-pin": [{ path: "M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0z" }, { circle: [12, 10, 3] }],
  clock: [{ circle: [12, 12, 10] }, { path: "M12 6v6l4 2" }],
  facebook: [{ path: "M18 2h-3a5 5 0 0 0-5 5v3H7v4h3v8h4v-8h3l1-4h-4V7a1 1 0 0 1 1-1h3z" }],
  instagram: [{ rect: [2, 2, 20, 20, 5] }, { circle: [12, 12, 4] }, { path: "M17.5 6.5h.01" }],
  linkedin: [
    { path: "M16 8a6 6 0 0 1 6 6v7h-4v-7a2 2 0 0 0-4 0v7h-4v-7a6 6 0 0 1 6-6z" },
    { rect: [2, 9, 4, 12, 0] },
    { circle: [4, 4, 2] },
  ],
  tiktok: [
    {
      path: "M16 3c.3 2.6 2 4.3 4.5 4.5v3.2c-1.7 0-3.2-.5-4.5-1.4V15a6 6 0 1 1-6-6v3.3A2.7 2.7 0 1 0 12.7 15V3z",
    },
  ],
  youtube: [
    {
      path: "M2.5 17a24 24 0 0 1 0-10 2 2 0 0 1 1.4-1.4 49.6 49.6 0 0 1 16.2 0A2 2 0 0 1 21.5 7a24 24 0 0 1 0 10 2 2 0 0 1-1.4 1.4 49.6 49.6 0 0 1-16.2 0A2 2 0 0 1 2.5 17",
    },
    { path: "m10 15 5-3-5-3z" },
  ],
  x: [{ path: "M4 4l11.7 16H20L8.3 4z" }, { path: "M4 20l6.8-6.8M20 4l-6.8 6.8" }],
  check: [{ path: "M20 6 9 17l-5-5" }],
  arrow: [{ path: "M5 12h14M12 5l7 7-7 7" }],
  "chevron-left": [{ path: "m15 18-6-6 6-6" }],
  "chevron-right": [{ path: "m9 18 6-6-6-6" }],
  "chevron-down": [{ path: "m6 9 6 6 6-6" }],
  menu: [{ path: "M4 6h16M4 12h16M4 18h16" }],
  close: [{ path: "M18 6 6 18M6 6l12 12" }],
  star: [{ path: "M12 2l3.1 6.3 6.9 1-5 4.9 1.2 6.8L12 17.8 5.8 21l1.2-6.8-5-4.9 6.9-1z" }],
  quote: [
    { path: "M10 11H6a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v6a5 5 0 0 1-5 5" },
    { path: "M19 11h-4a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v6a5 5 0 0 1-5 5" },
  ],
  download: [{ path: "M12 3v12M7 10l5 5 5-5M5 21h14" }],
} satisfies Record<string, readonly Shape[]>;

export type IconName = keyof typeof icons;

export const iconNames = Object.keys(icons) as IconName[];

export type IconProps = {
  name: IconName;
  className?: string;
  /** Accessible name; without it the icon is hidden from assistive technology. */
  title?: string;
  /** Fill the shape instead of outlining it (stars in a rating). */
  filled?: boolean;
};

/** An inline SVG icon drawn in the current text colour; sized by `className` (default 1.25em). */
export function Icon({ name, className, title, filled = false }: IconProps) {
  const shapes: readonly Shape[] = icons[name];
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      width="1.25em"
      height="1.25em"
      fill={filled ? "currentColor" : "none"}
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      role={title ? "img" : undefined}
      aria-hidden={title ? undefined : true}
      aria-label={title}
      focusable="false"
    >
      {shapes.map((shape, index) => {
        const key = `${index}`;
        if ("path" in shape) return <path key={key} d={shape.path} />;
        if ("circle" in shape) {
          const [cx, cy, r] = shape.circle;
          return <circle key={key} cx={cx} cy={cy} r={r} />;
        }
        const [x, y, width, height, rx] = shape.rect;
        return <rect key={key} x={x} y={y} width={width} height={height} rx={rx} />;
      })}
    </svg>
  );
}
