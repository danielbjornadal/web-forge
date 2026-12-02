import { Container, field, Heading, Icon, Image, Link, Section } from "@forge/kit";
import { headingId, itemKey, SectionIntro } from "../parts";
import { cx, useTemplateStyle } from "../style";
import type { SectionComponentProps } from "../types";

export function ServicesSection({ id, variant, props }: SectionComponentProps<"services">) {
  const style = useTemplateStyle();
  const list = variant === "list";
  const columns =
    props.items.length % 3 === 0 || props.items.length > 4
      ? "sm:grid-cols-2 lg:grid-cols-3"
      : "sm:grid-cols-2";

  return (
    <Section
      id={id}
      labelledBy={props.heading ? headingId(id) : undefined}
      className={style.alternate}
    >
      <Container>
        <SectionIntro sectionId={id} heading={props.heading} intro={props.intro} />
        <ul
          className={cx(
            "grid gap-gutter",
            list ? cx("max-w-4xl", style.align === "center" && "mx-auto") : columns,
          )}
        >
          {props.items.map((item, index) => (
            <li
              key={itemKey(index, item.title)}
              className={cx(
                style.card,
                "flex gap-5",
                list ? "flex-col sm:flex-row sm:items-start" : "flex-col",
              )}
              {...field(`items.${index}`)}
            >
              {item.image && (
                <Image
                  image={item.image}
                  sizes={
                    list
                      ? "(min-width: 640px) 12rem, 100vw"
                      : "(min-width: 1024px) 33vw, (min-width: 640px) 50vw, 100vw"
                  }
                  pictureClassName={cx(list && "sm:w-48 sm:shrink-0")}
                  className={cx("aspect-[4/3] w-full object-cover", style.image)}
                />
              )}
              <div className="flex flex-1 flex-col">
                <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                  <Heading level={3} className="text-xl font-semibold">
                    {item.title}
                  </Heading>
                  {item.price && <p className="font-semibold text-primary">{item.price}</p>}
                </div>
                {item.description && (
                  <p className="mt-2 whitespace-pre-line text-muted">{item.description}</p>
                )}
                {item.link && (
                  <p className="mt-auto pt-4">
                    <Link
                      to={item.link}
                      className="inline-flex min-h-11 items-center gap-2 font-semibold text-primary underline"
                    >
                      {item.link.label}
                      <Icon name="arrow" className="size-4" />
                    </Link>
                  </p>
                )}
              </div>
            </li>
          ))}
        </ul>
      </Container>
    </Section>
  );
}
