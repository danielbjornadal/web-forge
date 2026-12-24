import { Container, Section, useRenderContext } from "@forge/kit";
import { useMessages } from "../messages";
import { Carousel, headingId, itemKey, PreviewNotice, QuoteCard, SectionIntro } from "../parts";
import { cx, useTemplateStyle } from "../style";
import type { SectionComponentProps } from "../types";

/**
 * The newest comments customers gave after a booking, and how the business handles them, which
 * readers must be told. Left out while the site has none; a preview says so.
 */
export function ReviewsSection({ id, variant, props }: SectionComponentProps<"reviews">) {
  const { locale, reviews } = useRenderContext();
  const { reviews: messages } = useMessages();
  const style = useTemplateStyle();
  const shown = reviews?.items.slice(0, props.count) ?? [];
  if (!reviews || shown.length === 0) return <PreviewNotice>{messages.empty}</PreviewNotice>;

  const carousel = variant === "carousel";
  const monthFormat = new Intl.DateTimeFormat(locale, {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
  const items = shown.map((review, index) => (
    <QuoteCard
      key={itemKey(index, review.month)}
      quote={review.comment}
      rating={review.rating}
      author={review.author ?? messages.anonymous}
      detail={monthFormat.format(new Date(`${review.month}-01T00:00:00Z`))}
      carousel={carousel}
    />
  ));
  return (
    <Section
      id={id}
      labelledBy={props.heading ? headingId(id) : undefined}
      className={style.alternate}
    >
      <Container>
        <SectionIntro sectionId={id} heading={props.heading} intro={props.intro} />
        {carousel ? (
          <Carousel>{items}</Carousel>
        ) : (
          <ul className="grid gap-gutter md:grid-cols-2 lg:grid-cols-3">{items}</ul>
        )}
        <p className={cx("mt-6 text-sm text-muted", style.align === "center" && "text-center")}>
          {reviews.moderated ? messages.moderated : messages.unmoderated}
        </p>
      </Container>
    </Section>
  );
}
