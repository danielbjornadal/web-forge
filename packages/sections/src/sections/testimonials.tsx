import { Container, field, Section } from "@forge/kit";
import { Carousel, headingId, itemKey, QuoteCard, SectionIntro } from "../parts";
import { useTemplateStyle } from "../style";
import type { SectionComponentProps } from "../types";

export function TestimonialsSection({ id, variant, props }: SectionComponentProps<"testimonials">) {
  const style = useTemplateStyle();
  const carousel = variant === "carousel";

  const items = props.items.map((item, index) => (
    <QuoteCard
      key={itemKey(index, item.author)}
      quote={item.quote}
      rating={item.rating}
      author={item.author}
      detail={item.role}
      image={item.image}
      carousel={carousel}
      mark={field(`items.${index}`)}
    />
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
