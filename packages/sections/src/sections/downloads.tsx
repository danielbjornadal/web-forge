import { Container, field, formatFileSize, Icon, Section, useRenderContext } from "@forge/kit";
import { useMessages } from "../messages";
import { headingId, itemKey, SectionIntro } from "../parts";
import { cx, useTemplateStyle } from "../style";
import type { SectionComponentProps } from "../types";

function fileType(mime: string, filename: string | undefined): string {
  const extension = filename?.split(".").pop();
  if (extension && extension !== filename && extension.length <= 5) return extension.toUpperCase();
  return (mime.split("/").pop() ?? mime).toUpperCase();
}

export function DownloadsSection({ id, variant, props }: SectionComponentProps<"downloads">) {
  const context = useRenderContext();
  const messages = useMessages();
  const style = useTemplateStyle();
  const cards = variant === "cards";

  return (
    <Section id={id} labelledBy={props.heading ? headingId(id) : undefined}>
      <Container width={cards ? "default" : "narrow"}>
        <SectionIntro sectionId={id} heading={props.heading} intro={props.intro} />
        <ul className={cx("grid gap-4", cards && "sm:grid-cols-2 lg:grid-cols-3")}>
          {props.files.map((item, index) => {
            const media = context.resolveMedia(item.file.mediaId);
            if (!media) return null;
            const details = [
              fileType(media.mime, media.filename),
              media.byteSize !== undefined
                ? formatFileSize(media.byteSize, context.locale)
                : undefined,
            ]
              .filter(Boolean)
              .join(", ");
            return (
              <li key={itemKey(index, item.file.mediaId)} {...field(`files.${index}`)}>
                <a
                  href={media.url()}
                  download={media.filename ?? true}
                  className={cx(
                    style.card,
                    "group flex h-full gap-4 no-underline hover:bg-surface",
                    cards ? "flex-col" : "items-center",
                  )}
                >
                  <span
                    className={cx(
                      "inline-flex size-12 shrink-0 items-center justify-center rounded-theme",
                      style.band,
                    )}
                  >
                    <Icon name="download" className="size-6" />
                  </span>
                  <span className="flex-1">
                    <span className="block font-semibold underline-offset-4 group-hover:underline">
                      {item.title}
                    </span>
                    {item.description && (
                      <span className="mt-1 block text-sm text-muted">{item.description}</span>
                    )}
                    <span className="mt-1 block text-sm text-muted">
                      <span className="sr-only">{messages.download}: </span>
                      {details}
                    </span>
                  </span>
                </a>
              </li>
            );
          })}
        </ul>
      </Container>
    </Section>
  );
}
