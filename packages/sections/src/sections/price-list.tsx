import { Container, field, Heading, Section } from "@forge/kit";
import { headingId, itemKey, SectionIntro } from "../parts";
import { cx, useTemplateStyle } from "../style";
import type { SectionComponentProps } from "../types";

export function PriceListSection({ id, variant, props }: SectionComponentProps<"priceList">) {
  const style = useTemplateStyle();
  const columns = variant === "columns" && props.categories.length > 1;

  return (
    <Section
      id={id}
      labelledBy={props.heading ? headingId(id) : undefined}
      className={style.alternate}
    >
      <Container width={columns ? "default" : "narrow"}>
        <SectionIntro sectionId={id} heading={props.heading} intro={props.intro} />
        <div className={cx("grid gap-x-16 gap-y-12", columns && "md:grid-cols-2")}>
          {props.categories.map((category, index) => (
            <div key={itemKey(index, category.name ?? "")} {...field(`categories.${index}`)}>
              {category.name && (
                <Heading
                  level={3}
                  className="mb-4 border-b-2 border-primary pb-2 text-2xl font-semibold text-primary"
                >
                  {category.name}
                </Heading>
              )}
              <ul className="space-y-4">
                {category.items.map((item, itemIndex) => (
                  <li key={itemKey(itemIndex, item.name)}>
                    {item.price ? (
                      <div className="flex items-baseline gap-3">
                        <span className="font-semibold">{item.name}</span>
                        <span
                          aria-hidden="true"
                          className="min-w-4 flex-1 translate-y-[-0.25em] border-b border-dotted border-muted/60"
                        />
                        <span className="shrink-0 font-semibold whitespace-nowrap">
                          {item.price}
                        </span>
                      </div>
                    ) : (
                      <p className="font-semibold">{item.name}</p>
                    )}
                    {item.description && (
                      <p className="mt-1 text-sm text-muted">{item.description}</p>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        {props.footnote && (
          <p
            className={cx(
              "mt-10 text-sm whitespace-pre-line text-muted",
              style.align === "center" && "text-center",
            )}
            {...field("footnote")}
          >
            {props.footnote}
          </p>
        )}
      </Container>
    </Section>
  );
}
