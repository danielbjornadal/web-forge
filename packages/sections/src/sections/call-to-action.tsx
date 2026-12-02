import { Button, Container, field, Heading, Section } from "@forge/kit";
import { headingId, useSectionHeadingLevel } from "../parts";
import { cx, useTemplateStyle } from "../style";
import type { SectionComponentProps } from "../types";

export function CallToActionSection({ id, variant, props }: SectionComponentProps<"callToAction">) {
  const style = useTemplateStyle();
  const level = useSectionHeadingLevel(id);
  const banner = variant === "banner";
  const centered = banner ? style.align === "center" : true;

  const content = (
    <div
      className={cx(
        "flex flex-col gap-6",
        centered ? "items-center text-center" : "md:flex-row md:items-center md:justify-between",
      )}
    >
      <div className={cx(centered && "max-w-2xl")}>
        <Heading
          level={level}
          id={headingId(id)}
          className="text-3xl font-bold tracking-tight sm:text-4xl"
          {...field("heading")}
        >
          {props.heading}
        </Heading>
        {props.text && (
          <p className="mt-4 text-lg whitespace-pre-line" {...field("text")}>
            {props.text}
          </p>
        )}
      </div>
      <div className="flex shrink-0 flex-wrap justify-center gap-3">
        <Button link={props.primaryAction} variant="light" {...field("primaryAction")} />
        {props.secondaryAction && (
          <Button link={props.secondaryAction} variant="outline" {...field("secondaryAction")} />
        )}
      </div>
    </div>
  );

  if (banner)
    return (
      <Section id={id} labelledBy={headingId(id)} className={style.band}>
        <Container>{content}</Container>
      </Section>
    );

  return (
    <Section id={id} labelledBy={headingId(id)}>
      <Container>
        <div className={cx("rounded-box px-6 py-12 shadow-lg sm:px-12", style.band)}>{content}</div>
      </Container>
    </Section>
  );
}
