import { Button, Container, field, Heading, Image, Section, useRenderContext } from "@forge/kit";
import { headingId } from "../parts";
import { cx, useTemplateStyle } from "../style";
import type { SectionComponentProps } from "../types";

export function HeroSection({ id, variant, props }: SectionComponentProps<"hero">) {
  const context = useRenderContext();
  const style = useTemplateStyle();
  const background = variant === "image-background" && props.image;
  const modern = style.align === "start";
  const split = variant === "split" && (Boolean(props.image) || modern);
  const centered = variant === "centered" || Boolean(background) || (!split && !modern);

  const actions = (props.primaryAction || props.secondaryAction) && (
    <div className={cx("mt-8 flex flex-wrap gap-3", centered && "justify-center")}>
      {props.primaryAction && (
        <Button
          link={props.primaryAction}
          variant={background ? "light" : "primary"}
          {...field("primaryAction")}
        />
      )}
      {props.secondaryAction && (
        <Button
          link={props.secondaryAction}
          variant={background ? "outline" : "secondary"}
          className={cx(background && "text-background")}
          {...field("secondaryAction")}
        />
      )}
    </div>
  );

  const text = (
    <div className={cx(centered ? "mx-auto max-w-3xl text-center" : "max-w-2xl")}>
      {props.eyebrow && (
        <p
          className={
            background
              ? "text-sm font-semibold tracking-[0.2em] text-background uppercase"
              : style.eyebrow
          }
          {...field("eyebrow")}
        >
          {props.eyebrow}
        </p>
      )}
      <Heading
        level={1}
        id={headingId(id)}
        className={cx(
          "mt-2",
          style.heroHeading,
          background ? "text-background" : style.heroHeadingColour,
        )}
        {...field("heading")}
      >
        {props.heading}
      </Heading>
      {props.subheading && (
        <p
          className={cx(
            "mt-6 text-lg whitespace-pre-line sm:text-xl",
            background ? "text-background" : "text-muted",
          )}
          {...field("subheading")}
        >
          {props.subheading}
        </p>
      )}
      {actions}
    </div>
  );

  if (background) {
    return (
      <Section id={id} labelledBy={headingId(id)} className="relative isolate overflow-hidden">
        <Image
          image={props.image}
          alt=""
          priority
          sizes="100vw"
          pictureClassName="absolute inset-0 -z-10"
          className="h-full w-full object-cover"
          {...field("image")}
        />
        <div className="absolute inset-0 -z-10 bg-text/65" />
        <Container className="py-16 sm:py-24">{text}</Container>
      </Section>
    );
  }

  if (split) {
    return (
      <Section
        id={id}
        labelledBy={headingId(id)}
        className={cx(modern && "bg-surface", "overflow-hidden")}
      >
        <Container
          className={cx(
            "grid items-center gap-10",
            modern ? "lg:grid-cols-[1.1fr_1fr]" : "md:grid-cols-2",
          )}
        >
          {text}
          {props.image ? (
            <Image
              image={props.image}
              priority
              sizes="(min-width: 768px) 50vw, 100vw"
              className={cx(
                "aspect-[4/3] w-full object-cover shadow-xl",
                style.image,
                modern && "lg:aspect-[4/5]",
              )}
              {...field("image")}
            />
          ) : (
            <div
              aria-hidden="true"
              className={cx(
                "hidden aspect-[4/3] items-end bg-primary p-8 font-heading text-4xl font-extrabold text-background lg:flex",
                style.image,
              )}
            >
              {context.site.name}
            </div>
          )}
        </Container>
      </Section>
    );
  }

  return (
    <Section id={id} labelledBy={headingId(id)}>
      <Container>
        {text}
        {props.image && (
          <Image
            image={props.image}
            priority
            sizes="(min-width: 1280px) 72rem, 100vw"
            pictureClassName="mt-12 block"
            className={cx("mx-auto aspect-[16/9] w-full object-cover", style.image)}
            {...field("image")}
          />
        )}
      </Container>
    </Section>
  );
}
