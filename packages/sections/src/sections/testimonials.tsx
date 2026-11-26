import { Container, field, Icon, Image, Section } from "@forge/kit";
import { Carousel, headingId, itemKey, SectionIntro, Stars } from "../parts";
import { cx, useTemplateStyle } from "../style";
import type { SectionComponentProps } from "../types";

export function TestimonialsSection({ id, variant, props }: SectionComponentProps<"testimonials">) {
  const style = useTemplateStyle();
  const carousel = variant === "carousel";

  const items = props.items.map((item, index) => (
    <li
      key={itemKey(index, item.author)}
      className={cx(
        style.card,
        "flex flex-col",
        carousel && "w-full shrink-0 snap-center sm:w-[80%] lg:w-[60%]",
      )}
      data-carousel-item={carousel ? "" : undefined}
      {...field(`items.${index}`)}
    >
      <figure className="flex h-full flex-col">
        <Icon name="quote" className="size-8 text-accent" />
        {item.rating !== undefined && (
          <div className="mt-3">
            <Stars rating={item.rating} />
          </div>
        )}
        <blockquote className={cx("mt-4 flex-1 text-lg", carousel && "sm:text-xl")}>
          <p className="whitespace-pre-line">{item.quote}</p>
        </blockquote>
        <figcaption className="mt-6 flex items-center gap-3">
          {item.image && (
            <Image
              image={item.image}
              alt=""
              sizes="3rem"
              className="size-12 rounded-full object-cover"
            />
          )}
          <span>
            <span className="block font-semibold">{item.author}</span>
            {item.role && <span className="block text-sm text-muted">{item.role}</span>}
          </span>
        </figcaption>
      </figure>
    </li>
  ));

  return (
    <Section
      id={id}
      labelledBy={props.heading ? headingId(id) : undefined}
      className={style.alternate}
    >
      <Container>
        <SectionIntro sectionId={id} heading={props.heading} />
        {carousel ? (
          <Carousel>{items}</Carousel>
        ) : (
          <ul className="grid gap-gutter md:grid-cols-2 lg:grid-cols-3">{items}</ul>
        )}
      </Container>
    </Section>
  );
}
