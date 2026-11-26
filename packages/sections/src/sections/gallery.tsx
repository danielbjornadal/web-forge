import { Container, field, Image, Section, useRenderContext } from "@forge/kit";
import { useMessages } from "../messages";
import { Carousel, headingId, itemKey, SectionIntro } from "../parts";
import { cx } from "../style";
import type { SectionComponentProps } from "../types";

export function GallerySection({ id, variant, props }: SectionComponentProps<"gallery">) {
  const context = useRenderContext();
  const messages = useMessages();
  const carousel = variant === "carousel";
  const masonry = variant === "masonry";

  const items = props.images.map((photo, index) => {
    const media = context.resolveMedia(photo.image.mediaId);
    if (!media) return null;
    const largest = [...(media.variants ?? [])]
      .filter((v) => v.format === "webp" || v.format === "jpeg")
      .sort((a, b) => b.width - a.width)[0];
    const large = largest ? media.url(largest) : media.url();
    const alt = photo.image.alt ?? media.alt ?? "";
    return (
      <li
        key={itemKey(index, photo.image.mediaId)}
        className={cx(
          carousel && "w-[85%] shrink-0 snap-center sm:w-[60%] lg:w-[45%]",
          masonry && "mb-gutter break-inside-avoid",
        )}
        data-carousel-item={carousel ? "" : undefined}
        {...field(`images.${index}`)}
      >
        <figure>
          <a
            href={large}
            data-lightbox={id}
            data-caption={photo.caption}
            className="group block overflow-hidden rounded-theme"
            aria-label={alt ? `${alt} – ${messages.viewLarger}` : messages.viewLarger}
          >
            <Image
              image={photo.image}
              sizes={carousel ? "(min-width: 1024px) 45vw, 85vw" : "(min-width: 1024px) 33vw, 50vw"}
              className={cx(
                "w-full transition-transform duration-300 group-hover:scale-105 motion-reduce:transition-none motion-reduce:group-hover:scale-100",
                masonry ? "h-auto" : "aspect-square object-cover",
                carousel && "aspect-[4/3]",
              )}
            />
          </a>
          {photo.caption && (
            <figcaption className="mt-2 text-sm text-muted">{photo.caption}</figcaption>
          )}
        </figure>
      </li>
    );
  });

  return (
    <Section id={id} labelledBy={props.heading ? headingId(id) : undefined}>
      <Container>
        <SectionIntro sectionId={id} heading={props.heading} intro={props.intro} />
        {carousel ? (
          <Carousel>{items}</Carousel>
        ) : (
          <ul
            className={cx(
              masonry
                ? "columns-2 gap-gutter md:columns-3"
                : "grid grid-cols-2 gap-gutter md:grid-cols-3",
            )}
          >
            {items}
          </ul>
        )}
      </Container>
    </Section>
  );
}
