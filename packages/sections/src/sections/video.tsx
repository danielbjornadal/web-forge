import { Container, field, Section } from "@forge/kit";
import { videoEmbedUrl } from "../embeds";
import { useMessages } from "../messages";
import { headingId, PreviewNotice, SectionIntro } from "../parts";
import { cx, useTemplateStyle } from "../style";
import type { SectionComponentProps } from "../types";

export function VideoSection({ id, variant, props }: SectionComponentProps<"video">) {
  const messages = useMessages();
  const style = useTemplateStyle();
  const src = videoEmbedUrl(props.url);
  if (!src) return <PreviewNotice>{messages.previewIssue}</PreviewNotice>;
  const fullWidth = variant === "full-width";

  const frame = (
    <figure>
      <div
        className={cx("aspect-video overflow-hidden bg-text", !fullWidth && style.image)}
        {...field("url")}
      >
        <iframe
          src={src}
          title={props.heading || props.caption || messages.videoTitle}
          loading="lazy"
          allow="encrypted-media; picture-in-picture; fullscreen"
          allowFullScreen
          referrerPolicy="strict-origin-when-cross-origin"
          className="h-full w-full border-0"
        />
      </div>
      {props.caption && (
        <figcaption className="mt-3 text-center text-sm text-muted" {...field("caption")}>
          {props.caption}
        </figcaption>
      )}
    </figure>
  );

  return (
    <Section id={id} labelledBy={props.heading ? headingId(id) : undefined}>
      <Container>
        <SectionIntro sectionId={id} heading={props.heading} />
      </Container>
      {fullWidth ? frame : <Container width="narrow">{frame}</Container>}
    </Section>
  );
}
