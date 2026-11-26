import { useEffect, useRef, useState } from "react";
import { postToPreview, usePreviewMessages } from "../../../editor/preview-messages";
import { useI18n } from "../../../i18n";
import { cx } from "../../../ui/cx";
import { Spinner } from "../../../ui/misc";

export type Viewport = "desktop" | "mobile";

type Slot = { src: string | null; loadKey: number };

/**
 * The draft preview in a frame. A reload loads the page in a second, hidden frame and
 * swaps it in once loaded and scrolled to where the owner was, so the preview does not flash.
 */
export function PreviewFrame({
  url,
  version,
  viewport,
  highlight,
  onSelect,
  title,
}: {
  url: string | null;
  /** A change reloads the preview. */
  version: number;
  viewport: Viewport;
  highlight: string | null;
  onSelect: (sectionId: string, field: string | null) => void;
  title: string;
}) {
  const { t } = useI18n();
  const origin = url ? new URL(url).origin : null;
  const frames = useRef<(HTMLIFrameElement | null)[]>([null, null]);
  const scroll = useRef(0);
  const [slots, setSlots] = useState<Slot[]>([
    { src: null, loadKey: 0 },
    { src: null, loadKey: 0 },
  ]);
  const slotsRef = useRef(slots);
  slotsRef.current = slots;
  const [active, setActive] = useState(0);
  const activeRef = useRef(active);
  activeRef.current = active;
  const [loading, setLoading] = useState<number | null>(null);
  const highlightRef = useRef(highlight);
  highlightRef.current = highlight;
  const lastUrl = useRef<string | null>(null);

  usePreviewMessages(origin, {
    onSelect,
    onScroll: (y) => {
      scroll.current = y;
    },
  });

  // biome-ignore lint/correctness/useExhaustiveDependencies: `version` asks for a reload of the same address
  useEffect(() => {
    if (!url) return;
    if (lastUrl.current !== url) scroll.current = 0;
    lastUrl.current = url;
    const current = activeRef.current;
    const next = slotsRef.current[current]?.src === null ? current : 1 - current;
    setSlots((all) =>
      all.map((slot, i) => (i === next ? { src: url, loadKey: slot.loadKey + 1 } : slot)),
    );
    setLoading(next);
  }, [url, version]);

  useEffect(() => {
    postToPreview(frames.current[active] ?? null, origin, {
      type: "forge:highlight",
      sectionId: highlight,
    });
  }, [highlight, active, origin]);

  const onLoad = (index: number) => {
    if (loading !== index) return;
    const frame = frames.current[index] ?? null;
    postToPreview(frame, origin, { type: "forge:restore-scroll", y: scroll.current });
    postToPreview(frame, origin, { type: "forge:highlight", sectionId: highlightRef.current });
    setActive(index);
    setLoading(null);
  };

  return (
    <div className="relative flex h-full justify-center overflow-hidden">
      <div
        className={cx(
          "relative h-full bg-white",
          viewport === "mobile" ? "w-[390px] border-x border-line shadow-sm" : "w-full",
        )}
      >
        {slots.map((slot, index) =>
          slot.src ? (
            <iframe
              // biome-ignore lint/suspicious/noArrayIndexKey: the two frames are fixed slots
              key={`${index}-${slot.loadKey}`}
              ref={(element) => {
                frames.current[index] = element;
              }}
              src={slot.src}
              title={title}
              onLoad={() => onLoad(index)}
              className={cx(
                "absolute inset-0 size-full border-0",
                index === active ? "visible" : "invisible",
              )}
              tabIndex={index === active ? 0 : -1}
              aria-hidden={index === active ? undefined : true}
            />
          ) : null,
        )}
      </div>
      {loading !== null && (
        <div className="absolute top-3 right-3 rounded-full bg-white/90 px-3 py-1 shadow-sm">
          <Spinner label={t.editor.previewUpdating} />
        </div>
      )}
    </div>
  );
}
