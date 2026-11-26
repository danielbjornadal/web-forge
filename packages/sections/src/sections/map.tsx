import { Container, Icon, Section, useRenderContext } from "@forge/kit";
import { mapEmbedUrl, mapLinkUrl } from "../embeds";
import { useMessages } from "../messages";
import { addressLines, headingId, PreviewNotice, SectionIntro } from "../parts";
import { cx, useTemplateStyle } from "../style";
import type { SectionComponentProps } from "../types";

export function MapSection({ id, variant, props }: SectionComponentProps<"map">) {
  const context = useRenderContext();
  const messages = useMessages();
  const style = useTemplateStyle();
  const address = props.address || addressLines(context.site.business?.address).join(", ");
  if (!address) return <PreviewNotice>{messages.previewIssue}</PreviewNotice>;
  const fullWidth = variant === "full-width";

  const frame = (
    <iframe
      src={mapEmbedUrl(address, props.zoom)}
      title={messages.mapTitle(address)}
      loading="lazy"
      className={cx("h-[24rem] w-full border-0 md:h-[28rem]", !fullWidth && style.image)}
    />
  );

  return (
    <Section
      id={id}
      labelledBy={props.heading ? headingId(id) : undefined}
      className={cx(fullWidth && "pb-0")}
    >
      <Container>
        <SectionIntro sectionId={id} heading={props.heading} />
      </Container>
      {fullWidth ? frame : <Container>{frame}</Container>}
      <Container className={cx("mt-4", fullWidth && "pb-section")}>
        <a
          href={mapLinkUrl(address)}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-11 items-center gap-2 font-semibold text-primary underline"
        >
          <Icon name="map-pin" className="size-5" />
          {messages.openMap}
        </a>
      </Container>
    </Section>
  );
}
