import { Container, field, Image, Link, Section } from "@forge/kit";
import { headingId, itemKey, SectionIntro } from "../parts";
import { cx } from "../style";
import type { SectionComponentProps } from "../types";

export function LogosSection({ id, variant, props }: SectionComponentProps<"logos">) {
  const grid = variant === "grid";

  return (
    <Section id={id} labelledBy={props.heading ? headingId(id) : undefined}>
      <Container>
        <SectionIntro sectionId={id} heading={props.heading} />
        <ul
          className={cx(
            "items-center gap-gutter",
            grid
              ? "grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4"
              : "flex flex-wrap justify-center gap-x-12",
          )}
        >
          {props.logos.map((logo, index) => {
            const image = (
              <Image
                image={logo.image}
                alt={logo.name}
                sizes="12rem"
                className="mx-auto h-12 w-auto max-w-[10rem] object-contain grayscale transition hover:grayscale-0 motion-reduce:transition-none"
              />
            );
            return (
              <li
                key={itemKey(index, logo.name)}
                className={cx("flex justify-center", grid && "rounded-theme bg-surface p-6")}
                {...field(`logos.${index}`)}
              >
                {logo.link ? (
                  <Link to={logo.link} className="block">
                    {image}
                  </Link>
                ) : (
                  image
                )}
              </li>
            );
          })}
        </ul>
      </Container>
    </Section>
  );
}
