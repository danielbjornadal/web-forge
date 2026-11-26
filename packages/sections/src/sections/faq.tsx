import { Container, field, Heading, Icon, RichText, Section } from "@forge/kit";
import { headingId, itemKey, SectionIntro } from "../parts";
import { cx, useTemplateStyle } from "../style";
import type { SectionComponentProps } from "../types";

export function FaqSection({ id, variant, props }: SectionComponentProps<"faq">) {
  const style = useTemplateStyle();
  const accordion = variant === "accordion";

  return (
    <Section id={id} labelledBy={props.heading ? headingId(id) : undefined}>
      <Container width="narrow">
        <SectionIntro sectionId={id} heading={props.heading} intro={props.intro} />
        {accordion ? (
          <div className="divide-y divide-text/15 border-y border-text/15">
            {props.items.map((item, index) => (
              <details
                key={itemKey(index, item.question)}
                className="group"
                {...field(`items.${index}`)}
              >
                <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-4 py-4 text-lg font-semibold [&::-webkit-details-marker]:hidden">
                  <span>{item.question}</span>
                  <Icon
                    name="chevron-right"
                    className="size-5 shrink-0 transition-transform group-open:rotate-90 motion-reduce:transition-none"
                  />
                </summary>
                <RichText value={item.answer} className="pb-5 text-muted" />
              </details>
            ))}
          </div>
        ) : (
          <dl className="space-y-8">
            {props.items.map((item, index) => (
              <div
                key={itemKey(index, item.question)}
                className={cx(style.card)}
                {...field(`items.${index}`)}
              >
                <dt>
                  <Heading level={3} className="text-lg font-semibold">
                    {item.question}
                  </Heading>
                </dt>
                <dd className="mt-2">
                  <RichText value={item.answer} className="text-muted" />
                </dd>
              </div>
            ))}
          </dl>
        )}
      </Container>
    </Section>
  );
}
