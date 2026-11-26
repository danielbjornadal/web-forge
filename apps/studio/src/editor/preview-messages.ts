import { useEffect, useRef } from "react";

/**
 * Messages between the Studio and the preview script of the renderer
 * (`apps/renderer/src/client/preview.ts`).
 *
 * From the preview: `forge:select` (a click in a section, with the nearest `data-field`)
 * and `forge:scroll` (the page's scroll position). To the preview: `forge:highlight`
 * (outline a section, or none) and `forge:restore-scroll` (after a reload).
 */
export type FromPreview =
  | { type: "forge:select"; sectionId: string; field: string | null }
  | { type: "forge:scroll"; y: number };

export type ToPreview =
  | { type: "forge:highlight"; sectionId: string | null }
  | { type: "forge:restore-scroll"; y: number };

/** The message, when it comes from the preview's origin and has a known shape. */
export function readPreviewMessage(
  event: MessageEvent,
  previewOrigin: string | null,
): FromPreview | null {
  if (!previewOrigin || event.origin !== previewOrigin) return null;
  const data = event.data as Record<string, unknown> | null;
  if (!data || typeof data !== "object") return null;
  if (data.type === "forge:select" && typeof data.sectionId === "string" && data.sectionId)
    return {
      type: "forge:select",
      sectionId: data.sectionId,
      field: typeof data.field === "string" && data.field ? data.field : null,
    };
  if (data.type === "forge:scroll" && typeof data.y === "number" && Number.isFinite(data.y))
    return { type: "forge:scroll", y: data.y };
  return null;
}

export function usePreviewMessages(
  previewOrigin: string | null,
  handlers: {
    onSelect: (sectionId: string, field: string | null) => void;
    onScroll?: (y: number) => void;
  },
): void {
  const latest = useRef(handlers);
  latest.current = handlers;
  useEffect(() => {
    const listener = (event: MessageEvent) => {
      const message = readPreviewMessage(event, previewOrigin);
      if (message?.type === "forge:select")
        latest.current.onSelect(message.sectionId, message.field);
      if (message?.type === "forge:scroll") latest.current.onScroll?.(message.y);
    };
    window.addEventListener("message", listener);
    return () => window.removeEventListener("message", listener);
  }, [previewOrigin]);
}

export function postToPreview(
  frame: HTMLIFrameElement | null,
  previewOrigin: string | null,
  message: ToPreview,
): void {
  if (!frame?.contentWindow || !previewOrigin) return;
  frame.contentWindow.postMessage(message, previewOrigin);
}
