import { act, renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { usePreviewMessages } from "./preview-messages";

const previewOrigin = "http://preview.localhost:3200";

it.each([
  ["a message from another origin", "https://attacker.example", 0],
  ["a message from the preview's origin", previewOrigin, 1],
])("selects the section for %s only when it comes from the preview", (_name, origin, calls) => {
  const onSelect = vi.fn();
  renderHook(() => usePreviewMessages(previewOrigin, { onSelect }));
  act(() => {
    window.dispatchEvent(
      new MessageEvent("message", {
        origin,
        data: { type: "forge:select", sectionId: "hero-1", field: "primaryAction" },
      }),
    );
  });
  expect(onSelect).toHaveBeenCalledTimes(calls);
  if (calls > 0) expect(onSelect).toHaveBeenCalledWith("hero-1", "primaryAction");
});
