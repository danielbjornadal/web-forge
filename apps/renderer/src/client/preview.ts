/*
 * The script of draft previews inside the Studio's frame. A click in a section selects
 * it in the Studio (links and buttons do not navigate), hovering outlines a section,
 * and the Studio can outline a section and restore the scroll position after a reload.
 * Messages go only to, and are accepted only from, the Studio's origin in
 * `<html data-studio-origin>`.
 */

(() => {
  const studioOrigin = document.documentElement.dataset.studioOrigin;
  if (!studioOrigin || window.parent === window) return;

  const hoverOutline = "2px dashed rgba(47, 93, 138, 0.55)";
  const selectedOutline = "3px solid #2f5d8a";
  let hovered: HTMLElement | null = null;
  let selected: HTMLElement | null = null;

  const post = (message: Record<string, unknown>) =>
    window.parent.postMessage(message, studioOrigin);

  const paint = (element: HTMLElement | null) => {
    if (!element) return;
    element.style.outline =
      element === selected ? selectedOutline : element === hovered ? hoverOutline : "";
    element.style.outlineOffset = element === selected || element === hovered ? "-3px" : "";
  };

  const sectionOf = (target: EventTarget | null): HTMLElement | null =>
    target instanceof Element ? target.closest<HTMLElement>("[data-section-id]") : null;

  document.addEventListener(
    "click",
    (event) => {
      const section = sectionOf(event.target);
      if (!section) return;
      event.preventDefault();
      event.stopPropagation();
      const field = (event.target as Element).closest<HTMLElement>("[data-field]");
      post({
        type: "forge:select",
        sectionId: section.dataset.sectionId,
        field: field && section.contains(field) ? (field.dataset.field ?? null) : null,
      });
    },
    true,
  );

  document.addEventListener("submit", (event) => event.preventDefault(), true);

  document.addEventListener("mouseover", (event) => {
    const section = sectionOf(event.target);
    if (section === hovered) return;
    const previous = hovered;
    hovered = section;
    paint(previous);
    paint(section);
    if (section) section.style.cursor = "pointer";
  });

  document.addEventListener("mouseleave", () => {
    const previous = hovered;
    hovered = null;
    paint(previous);
  });

  let scrollTimer: ReturnType<typeof setTimeout> | undefined;
  window.addEventListener(
    "scroll",
    () => {
      clearTimeout(scrollTimer);
      scrollTimer = setTimeout(() => post({ type: "forge:scroll", y: window.scrollY }), 150);
    },
    { passive: true },
  );

  window.addEventListener("message", (event) => {
    if (event.origin !== studioOrigin || event.source !== window.parent) return;
    const data = event.data as { type?: unknown; sectionId?: unknown; y?: unknown } | null;
    if (!data || typeof data !== "object") return;
    if (data.type === "forge:highlight") {
      const id = typeof data.sectionId === "string" ? data.sectionId : null;
      const next = id
        ? document.querySelector<HTMLElement>(`[data-section-id="${CSS.escape(id)}"]`)
        : null;
      const previous = selected;
      selected = next;
      paint(previous);
      paint(next);
      if (next) {
        const box = next.getBoundingClientRect();
        if (box.bottom < 0 || box.top > window.innerHeight)
          next.scrollIntoView({ block: "start", behavior: "smooth" });
      }
    }
    if (
      data.type === "forge:restore-scroll" &&
      typeof data.y === "number" &&
      Number.isFinite(data.y)
    )
      window.scrollTo({ top: data.y, behavior: "instant" });
  });
})();
