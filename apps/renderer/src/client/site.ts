/*
 * The one script of every site. Each page works without it; it only enhances:
 * the mobile menu, carousels, the gallery lightbox, contact forms and calculators.
 */

import {
  type CalcOutputSpec,
  calcOutputText,
  readCalcLocale,
  readCalcOutput,
} from "@forge/kit/calc";

/** Button labels in the page's language, which the renderer puts on `<html>` as `data-label-*`. */
const root = document.documentElement.dataset;
const labels = {
  close: root.labelClose ?? "Close",
  previous: root.labelPrevious ?? "Previous",
  next: root.labelNext ?? "Next",
};
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function setUpMenus() {
  for (const menu of document.querySelectorAll<HTMLDetailsElement>("details[data-menu]")) {
    const summary = menu.querySelector("summary");
    menu.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && menu.open) {
        menu.open = false;
        summary?.focus();
      }
    });
    for (const link of menu.querySelectorAll("a"))
      link.addEventListener("click", () => {
        menu.open = false;
      });
    document.addEventListener("click", (event) => {
      if (menu.open && !menu.contains(event.target as Node)) menu.open = false;
    });
  }
}

function setUpCarousels() {
  for (const carousel of document.querySelectorAll<HTMLElement>("[data-carousel]")) {
    const track = carousel.querySelector<HTMLElement>("[data-carousel-track]");
    const controls = carousel.querySelector<HTMLElement>("[data-carousel-controls]");
    if (!track || !controls) continue;
    controls.hidden = false;
    const step = (direction: number) => {
      const item = track.querySelector<HTMLElement>("[data-carousel-item]");
      const gap = Number.parseFloat(getComputedStyle(track).columnGap) || 0;
      const width = item ? item.offsetWidth + gap : track.clientWidth;
      track.scrollBy({ left: direction * width, behavior: reducedMotion ? "auto" : "smooth" });
    };
    controls.querySelector("[data-carousel-prev]")?.addEventListener("click", () => step(-1));
    controls.querySelector("[data-carousel-next]")?.addEventListener("click", () => step(1));
  }
}

function button(label: string, text: string, className: string): HTMLButtonElement {
  const element = document.createElement("button");
  element.type = "button";
  element.className = className;
  element.setAttribute("aria-label", label);
  element.textContent = text;
  return element;
}

function setUpLightbox() {
  const links = [...document.querySelectorAll<HTMLAnchorElement>("a[data-lightbox]")];
  if (links.length === 0) return;

  const dialog = document.createElement("dialog");
  dialog.className =
    "m-auto max-h-none max-w-none bg-transparent p-0 text-white backdrop:bg-black/85 open:flex h-dvh w-dvw items-center justify-center";
  const figure = document.createElement("figure");
  figure.className = "flex max-h-full max-w-full flex-col items-center gap-3 p-4";
  // The image joins the figure only while the lightbox is open: an <img> without a source
  // in the page counts as a broken image to tools that check the page's images.
  const image = document.createElement("img");
  image.className = "max-h-[80dvh] max-w-[90vw] object-contain";
  const caption = document.createElement("figcaption");
  caption.className = "text-center text-sm";
  figure.append(caption);
  const control =
    "absolute flex size-12 items-center justify-center rounded-full bg-black/60 text-2xl text-white hover:bg-black/80";
  const close = button(labels.close, "×", `${control} top-4 right-4`);
  const previous = button(labels.previous, "‹", `${control} left-4 top-1/2 -translate-y-1/2`);
  const next = button(labels.next, "›", `${control} right-4 top-1/2 -translate-y-1/2`);
  dialog.append(figure, close, previous, next);
  document.body.append(dialog);

  let group: HTMLAnchorElement[] = [];
  let index = 0;
  let opener: HTMLAnchorElement | undefined;

  const show = (at: number) => {
    index = (at + group.length) % group.length;
    const link = group[index];
    if (!link) return;
    image.src = link.href;
    image.alt = link.querySelector("img")?.alt ?? "";
    if (!image.isConnected) figure.prepend(image);
    caption.textContent = link.dataset.caption ?? "";
    previous.hidden = next.hidden = group.length < 2;
  };

  for (const link of links)
    link.addEventListener("click", (event) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
      event.preventDefault();
      group = links.filter((other) => other.dataset.lightbox === link.dataset.lightbox);
      opener = link;
      show(group.indexOf(link));
      dialog.showModal();
      close.focus();
    });

  close.addEventListener("click", () => dialog.close());
  previous.addEventListener("click", () => show(index - 1));
  next.addEventListener("click", () => show(index + 1));
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) dialog.close();
  });
  dialog.addEventListener("keydown", (event) => {
    if (event.key === "ArrowLeft") show(index - 1);
    if (event.key === "ArrowRight") show(index + 1);
  });
  dialog.addEventListener("close", () => {
    image.remove();
    image.removeAttribute("src");
    opener?.focus();
  });
}

type TurnstileApi = { reset(container: Element): void };

function setUpForms() {
  for (const form of document.querySelectorAll<HTMLFormElement>("form[data-forge-form]")) {
    const status = form.querySelector<HTMLElement>("[data-form-status]");
    const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]');
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (status) status.textContent = form.dataset.sending ?? "";
      if (submit) submit.disabled = true;
      const body = new URLSearchParams();
      for (const [name, value] of new FormData(form))
        if (typeof value === "string") body.append(name, value);
      try {
        const response = await fetch(form.action, {
          method: "POST",
          body,
          headers: { Accept: "application/json" },
        });
        const answer = (await response.json().catch(() => null)) as {
          ok?: boolean;
          message?: string;
        } | null;
        if (!response.ok || !answer?.ok) throw new Error(`Status ${response.status}`);
        form.reset();
        if (status) status.textContent = answer.message ?? form.dataset.sent ?? "";
      } catch {
        if (status) status.textContent = form.dataset.failed ?? "";
      } finally {
        if (submit) submit.disabled = false;
        const widget = form.querySelector(".cf-turnstile");
        const turnstile = (window as { turnstile?: TurnstileApi }).turnstile;
        if (widget && turnstile) turnstile.reset(widget);
      }
    });
  }
}

function setUpCalculators() {
  for (const calculator of document.querySelectorAll<HTMLElement>("[data-calc]")) {
    const own = <T extends Element>(selector: string) =>
      [...calculator.querySelectorAll<T>(selector)].filter(
        (element) => element.closest("[data-calc]") === calculator,
      );
    const locale = readCalcLocale(calculator.dataset.calcLocale);
    const inputs = own<HTMLInputElement>("input[data-calc-input]");
    const outputs: Array<[HTMLOutputElement, CalcOutputSpec]> = [];
    for (const output of own<HTMLOutputElement>("output[data-calc-terms]")) {
      const spec = readCalcOutput({
        terms: output.dataset.calcTerms,
        base: output.dataset.calcBase,
        decimals: output.dataset.calcDecimals,
      });
      if (spec) outputs.push([output, spec]);
    }
    if (inputs.length === 0 || outputs.length === 0) continue;
    calculator.addEventListener("input", () => {
      const values: Record<string, number> = {};
      for (const input of inputs)
        if (input.name && input.value.trim() !== "") values[input.name] = Number(input.value);
      for (const [output, spec] of outputs)
        output.textContent = calcOutputText(spec, values, locale);
    });
  }
}

setUpMenus();
setUpCarousels();
setUpLightbox();
setUpForms();
setUpCalculators();
