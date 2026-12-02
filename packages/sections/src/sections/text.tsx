import { Container, field, Heading, Image, RichText, Section } from "@forge/kit";
import { headingId, useSectionHeadingLevel } from "../parts";
import { cx, useTemplateStyle } from "../style";
import type { SectionComponentProps } from "../types";

export function TextSection({ id, variant, props }: SectionComponentProps<"text">) {
  const style = useTemplateStyle();
  const level = useSectionHeadingLevel(id);
  const withImage = variant !== "standard" && props.image;
  const heading = props.heading && (
    <Heading
      level={level}
      id={headingId(id)}
      className={cx(style.heading, "mb-6")}
      {...field("heading")}
    >
      {props.heading}
    </Heading>
  );
  const body = <RichText value={props.body} className="text-lg" {...field("body")} />;

  if (withImage) {
    return (
      <Section id={id} labelledBy={props.heading ? headingId(id) : undefined}>
        <Container className="grid items-center gap-10 md:grid-cols-2 md:gap-16">
          <Image
            image={props.image}
            sizes="(min-width: 768px) 50vw, 100vw"
            pictureClassName={cx(variant === "image-right" && "md:order-last")}
            className={cx("aspect-[4/3] w-full object-cover", style.image)}
            {...field("image")}
          />
          <div>
            {heading}
            {body}
          </div>
        </Container>
      </Section>
    );
  }

  return (
    <Section id={id} labelledBy={props.heading ? headingId(id) : undefined}>
      <Container width="narrow">
        {heading}
        {body}
        {variant === "standard" && props.image && (
          <Image
            image={props.image}
            sizes="(min-width: 768px) 48rem, 100vw"
            pictureClassName="mt-10 block"
            className={cx("w-full object-cover", style.image)}
            {...field("image")}
          />
        )}
      </Container>
    </Section>
  );
}
