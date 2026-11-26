import type { ImageValue, MediaVariant, MediaVariantFormat } from "@forge/schema";
import { type ResolvedMedia, useRenderContext } from "./context";

export type ImageProps = {
  /** An image field's value; nothing renders when it is empty or the media item is missing. */
  image: ImageValue | undefined;
  /** The `sizes` attribute: how wide the image is shown, such as `(min-width: 768px) 50vw, 100vw`. */
  sizes?: string;
  /** Above the fold: load at once with high priority instead of lazily. */
  priority?: boolean;
  /** Overrides the alternative text of the value and the media item; `""` marks a decorative image. */
  alt?: string;
  /** Classes of the `<img>`. */
  className?: string;
  /** Classes of the `<picture>` wrapper. */
  pictureClassName?: string;
  "data-field"?: string;
};

const sourceFormats: readonly MediaVariantFormat[] = ["avif", "webp"];

function srcSet(media: ResolvedMedia, variants: MediaVariant[]): string {
  return [...variants]
    .sort((a, b) => a.width - b.width)
    .map((variant) => `${media.url(variant)} ${variant.width}w`)
    .join(", ");
}

/**
 * A responsive image: `<picture>` with AVIF and WebP sources from the media
 * item's variants, a JPEG or PNG fallback, `width`/`height` against layout
 * shift, and lazy loading unless `priority` is set.
 */
export function Image({
  image,
  sizes = "100vw",
  priority = false,
  alt,
  className,
  pictureClassName,
  "data-field": dataField,
}: ImageProps) {
  const context = useRenderContext();
  const media = image ? context.resolveMedia(image.mediaId) : undefined;
  if (!image || !media || media.kind !== "image") return null;

  const variants = media.variants ?? [];
  const byFormat = (format: MediaVariantFormat) => variants.filter((v) => v.format === format);
  const fallbackVariants = [...byFormat("jpeg"), ...byFormat("png")];
  const largest = [...variants].sort((a, b) => b.width - a.width)[0];
  const width = media.width ?? largest?.width;
  const height = media.height ?? largest?.height;
  const fallback = [...fallbackVariants].sort((a, b) => b.width - a.width)[0];

  return (
    <picture className={pictureClassName} data-field={dataField}>
      {sourceFormats.map((format) => {
        const list = byFormat(format);
        return list.length > 0 ? (
          <source
            key={format}
            type={`image/${format}`}
            srcSet={srcSet(media, list)}
            sizes={sizes}
          />
        ) : null;
      })}
      <img
        src={fallback ? media.url(fallback) : media.url()}
        srcSet={fallbackVariants.length > 0 ? srcSet(media, fallbackVariants) : undefined}
        sizes={fallbackVariants.length > 0 ? sizes : undefined}
        alt={alt ?? image.alt ?? media.alt ?? ""}
        width={width}
        height={height}
        loading={priority ? "eager" : "lazy"}
        fetchPriority={priority ? "high" : undefined}
        decoding="async"
        className={className}
      />
    </picture>
  );
}
