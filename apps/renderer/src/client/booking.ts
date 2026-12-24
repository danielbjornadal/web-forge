/*
 * The booking sections of a page. The visitor chooses a service, an employee or anyone
 * free, a day and a free time, fills in the form the page holds and books; while the site
 * takes no bookings, the section says so. A page opened from the link in a booking e-mail
 * (`#booking=<token>`) shows that booking, with a button to cancel it while that is
 * allowed, and a form for feedback once the customer is asked for it. In a draft preview (`data-preview`) the form shows from the start and sends
 * nothing.
 */

import type { BookingTexts } from "@forge/sections";
import { bookingTime, bookingZone } from "./booking-time";

type Service = {
  id: string;
  name: string;
  description: string | null;
  durationMinutes: number;
  arrivalWindow: boolean;
  confirmation: "manual" | "automatic";
  price: string | null;
};
type Employee = { id: string; name: string; title: string | null; serviceIds: string[] };
type Info =
  | { open: false }
  | { open: true; services: Service[]; employees: Employee[]; horizonDays: number };
type Slot = { startsAt: string; employeeIds: string[] };
type Day = {
  date: string;
  slots: Slot[];
  /** Starts of the arrival windows without a place left. */
  full: string[];
};
type BookingTiming = {
  startsAt: string;
  endsAt: string;
  arrivalWindow: boolean;
};
type Managed = BookingTiming & {
  status: string;
  serviceName: string;
  employeeName: string;
  canCancel: boolean;
  feedback: "open" | "given" | null;
};

const DAYS_SHOWN = 7;

const choice =
  "rounded-theme border border-text/30 px-3 py-2 text-left hover:border-primary aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-background";
const fullChoice =
  "cursor-not-allowed rounded-theme border border-text/15 bg-text/10 px-3 py-2 text-left text-muted";
const control =
  "mt-1 block w-full rounded-theme border border-text/30 bg-background px-3 py-2.5 font-normal text-text";
const button =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-theme px-5 py-2.5 font-semibold border-2 border-current text-primary hover:bg-primary/10 disabled:opacity-50";

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

const isoParts = new Intl.DateTimeFormat("en-US", {
  timeZone: bookingZone,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** The ISO date in Norway of an instant. */
function osloDate(instant: Date): string {
  const parts = isoParts.formatToParts(instant);
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

function setUp(root: HTMLElement) {
  const endpoint = root.dataset.endpoint ?? "";
  const texts = JSON.parse(root.dataset.texts ?? "{}") as BookingTexts;
  const locale = root.dataset.locale || "nb-NO";
  const norwegian = locale === "nb-NO" || locale === "nn-NO";
  const preview = root.dataset.preview !== undefined;
  const loading = root.querySelector<HTMLElement>("[data-booking-loading]");
  const closed = root.querySelector<HTMLElement>("[data-booking-closed]");
  const app = root.querySelector<HTMLElement>("[data-booking-app]");
  const steps = root.querySelector<HTMLElement>("[data-booking-steps]");
  const form = root.querySelector<HTMLFormElement>("form[data-booking-form]");
  const status = root.querySelector<HTMLElement>("[data-booking-status]");
  if (!loading || !closed || !app || !steps || !form || !status) return;
  loading.hidden = false;
  const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]');

  const dayFormat = new Intl.DateTimeFormat(locale, {
    timeZone: "UTC",
    weekday: "short",
    day: "numeric",
    month: norwegian ? "numeric" : "short",
  });
  const longDay = new Intl.DateTimeFormat(locale, {
    timeZone: bookingZone,
    weekday: "long",
    day: "numeric",
    month: "long",
  });
  const dayLabel = (date: string) => dayFormat.format(new Date(`${date}T12:00:00Z`));
  const when = (startsAt: string, timing: Service | BookingTiming) => {
    const date = longDay.format(new Date(startsAt));
    const label = timing.arrivalWindow ? `${texts.arrivalWindow}: ` : "";
    return `${label}${date} ${bookingTime(startsAt, timing)}`;
  };

  const show = () => {
    loading.hidden = true;
    closed.hidden = true;
    app.hidden = false;
  };
  /** The section's own message shows only when the site answered that nothing can be booked. */
  const showClosed = (answered: boolean) => {
    const text = closed.querySelector<HTMLElement>("[data-booking-closed-text]");
    if (answered && text) text.textContent = texts.closed;
    loading.hidden = true;
    closed.hidden = false;
  };
  const say = (text: string) => {
    status.textContent = text;
  };

  const post = async (path: string, body: URLSearchParams | object) =>
    fetch(`${endpoint}${path}`, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type":
          body instanceof URLSearchParams
            ? "application/x-www-form-urlencoded"
            : "application/json",
      },
      body: body instanceof URLSearchParams ? body : JSON.stringify(body),
    });

  const group = (label: string, children: HTMLElement[]) => {
    const fieldset = el("fieldset", "space-y-2");
    fieldset.append(el("legend", "mb-2 font-semibold", label));
    const row = el("div", "flex flex-wrap gap-2");
    row.append(...children);
    fieldset.append(row);
    return fieldset;
  };

  /**
   * A form for a rating and a comment. Only a comment can be shown on the website, so the
   * choice to allow that comes with one.
   */
  const feedbackForm = (token: string) => {
    const feedback = el("form", "space-y-4");
    const stars = texts.ratings.map((label, index) => {
      const value = String(index + 1);
      const option = el("label", "inline-flex min-h-11 cursor-pointer items-center gap-2 pr-3");
      const input = el("input", "size-4 accent-primary");
      Object.assign(input, { type: "radio", name: "rating", value, required: true });
      input.setAttribute("aria-label", label);
      const text = el("span", "", `${value} ★`);
      text.setAttribute("aria-hidden", "true");
      option.append(input, text);
      return option;
    });
    const comment = el("textarea", control);
    Object.assign(comment, { name: "comment", rows: 4, maxLength: 1000 });
    const commentLabel = el("label", "block font-medium", `${texts.comment} (${texts.optional})`);
    commentLabel.append(comment);
    const publish = el("input", "mt-1 size-4 shrink-0 accent-primary");
    Object.assign(publish, { type: "checkbox", name: "publish", value: "yes" });
    const publishLabel = el("label", "flex items-start gap-3");
    publishLabel.append(publish, el("span", "", texts.feedbackPublish));
    const name = el("input", control);
    Object.assign(name, { name: "displayName", maxLength: 80, autocomplete: "name" });
    const nameLabel = el("label", "block font-medium", `${texts.feedbackName} (${texts.optional})`);
    nameLabel.append(name);
    const showChoices = () => {
      publishLabel.hidden = !comment.value.trim();
      nameLabel.hidden = publishLabel.hidden || !publish.checked;
    };
    showChoices();
    feedback.addEventListener("input", showChoices);
    const send = el("button", button, texts.feedbackSubmit);
    send.type = "submit";
    feedback.append(
      el("h3", "text-xl font-semibold", texts.feedbackTitle),
      group(texts.feedbackRating, stars),
      commentLabel,
      publishLabel,
      nameLabel,
      send,
    );
    feedback.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (send.disabled) return;
      send.disabled = true;
      const body = Object.fromEntries(new FormData(feedback));
      const response = await post("/feedback", { ...body, token }).catch(() => null);
      const answer = (await response?.json().catch(() => null)) as { code?: string } | null;
      if (response?.ok || answer?.code === "feedback_given") {
        feedback.remove();
        say(texts.feedbackSent);
      } else {
        send.disabled = false;
        say(texts.feedbackFailed);
      }
    });
    return feedback;
  };

  /** The question how the booking was, and the choice not to be asked again. */
  const feedbackBox = (token: string, state: "open" | "given") => {
    const box = el("div", "space-y-4 border-t border-text/15 pt-6");
    box.append(state === "open" ? feedbackForm(token) : el("p", "", texts.feedbackSent));
    const stop = el("button", "min-h-11 text-left text-muted underline", texts.feedbackStop);
    stop.type = "button";
    stop.addEventListener("click", async () => {
      stop.disabled = true;
      const answer = await post("/stop-feedback", { token }).catch(() => null);
      if (answer?.ok) stop.remove();
      else stop.disabled = false;
      say(answer?.ok ? texts.feedbackStopped : texts.feedbackFailed);
    });
    box.append(stop);
    return box;
  };

  const statusTexts: Partial<Record<string, string>> = {
    requested: texts.statusRequested,
    confirmed: texts.statusConfirmed,
    completed: texts.statusCompleted,
    no_show: texts.statusMissed,
    declined: texts.statusDeclined,
    cancelled: texts.statusCancelled,
  };

  /** The booking a link names, cancelling it, and giving feedback on it. */
  const manage = async (token: string) => {
    show();
    form.hidden = true;
    say(texts.loading);
    const response = await post("/manage", { token }).catch(() => null);
    const booking = response?.ok ? ((await response.json()) as Managed) : null;
    if (!booking) {
      say(texts.linkInvalid);
      return;
    }
    say("");
    const over = Date.parse(booking.endsAt) <= Date.now();
    // Staff need not mark a booking completed once it has taken place.
    const shown = over && booking.status === "confirmed" ? "completed" : booking.status;
    const box = el("div", "space-y-3");
    const statusLine = el("p", "text-muted", statusTexts[shown]);
    box.append(
      el("h3", "text-xl font-semibold", texts.manageTitle),
      el(
        "p",
        "",
        `${booking.serviceName} ${booking.arrivalWindow ? "·" : texts.with} ${booking.employeeName}`,
      ),
      el("p", "font-medium", when(booking.startsAt, booking)),
      statusLine,
    );
    if (booking.canCancel) {
      const cancel = el("button", button, texts.cancel);
      cancel.type = "button";
      cancel.addEventListener("click", async () => {
        cancel.disabled = true;
        const answer = await post("/cancel", { token }).catch(() => null);
        if (answer?.ok) {
          cancel.remove();
          statusLine.textContent = texts.statusCancelled;
          say(texts.cancelled);
        } else {
          cancel.disabled = false;
          say(answer?.status === 409 ? texts.cannotCancel : texts.failed);
        }
      });
      box.append(cancel);
    } else if (shown === "confirmed" || shown === "requested")
      box.append(el("p", "", texts.cannotCancel));
    if (booking.feedback) box.append(feedbackBox(token, booking.feedback));
    steps.replaceChildren(box);
    root.scrollIntoView({ block: "start" });
  };

  const token = /^#booking=([\w.-]{20,200})$/.exec(location.hash)?.[1];
  if (token) {
    history.replaceState(null, "", location.pathname + location.search);
    void manage(token);
    return;
  }

  let info: Extract<Info, { open: true }> | null = null;
  const state = {
    service: null as Service | null,
    employeeId: "",
    from: osloDate(new Date()),
    slot: null as Slot | null,
    submissionId: "",
    days: null as Day[] | null,
  };
  let request = 0;

  const loadSlots = async () => {
    if (!state.service) return;
    const mine = ++request;
    state.slot = null;
    state.days = null;
    render();
    const query = new URLSearchParams({
      serviceId: state.service.id,
      from: state.from,
      to: addDays(state.from, DAYS_SHOWN - 1),
    });
    if (state.employeeId) query.set("employeeId", state.employeeId);
    const response = await fetch(`${endpoint}/slots?${query}`, {
      headers: { Accept: "application/json" },
    }).catch(() => null);
    // During a rollout, an API of an earlier version can answer without `full`.
    const days = response?.ok
      ? ((await response.json()) as { days: (Omit<Day, "full"> & Partial<Day>)[] }).days
      : [];
    if (mine !== request) return;
    state.days = days.map((day) => ({ ...day, full: day.full ?? [] }));
    render();
  };

  const render = () => {
    if (!info) return;
    const parts: HTMLElement[] = [];
    parts.push(
      group(
        texts.chooseService,
        info.services.map((service) => {
          const option = el("button", choice);
          option.type = "button";
          option.setAttribute("aria-pressed", String(service === state.service));
          option.append(el("span", "block font-medium", service.name));
          const timing = service.arrivalWindow
            ? texts.arrivalWindow
            : `${service.durationMinutes} ${texts.minutes}`;
          const details = [timing, service.price].filter(Boolean).join(" · ");
          option.append(el("span", "block text-sm opacity-80", details));
          option.addEventListener("click", () => {
            state.service = service;
            state.employeeId = "";
            state.slot = null;
            void loadSlots();
          });
          return option;
        }),
      ),
    );
    const { service } = state;
    if (service) {
      if (submit)
        submit.textContent = service.confirmation === "manual" ? texts.sendRequest : texts.submit;
      const employees = info.employees.filter((e) => e.serviceIds.includes(service.id));
      if (employees.length > 1) {
        const label = el("label", "block font-semibold", texts.chooseEmployee);
        const select = el("select", control);
        select.append(new Option(texts.anyone, ""));
        for (const employee of employees)
          select.append(
            new Option(
              employee.title ? `${employee.name} (${employee.title})` : employee.name,
              employee.id,
              false,
              employee.id === state.employeeId,
            ),
          );
        select.addEventListener("change", () => {
          state.employeeId = select.value;
          state.slot = null;
          void loadSlots();
        });
        label.append(select);
        parts.push(label);
      }

      const times = el("div", "space-y-3");
      const nav = el("div", "flex items-center justify-between gap-2");
      const earlier = el("button", button, texts.earlier);
      earlier.type = "button";
      earlier.disabled = state.from <= osloDate(new Date());
      earlier.addEventListener("click", () => {
        state.from = addDays(state.from, -DAYS_SHOWN);
        void loadSlots();
      });
      const later = el("button", button, texts.later);
      later.type = "button";
      later.disabled =
        state.from >= addDays(osloDate(new Date()), info.horizonDays - DAYS_SHOWN + 1);
      later.addEventListener("click", () => {
        state.from = addDays(state.from, DAYS_SHOWN);
        void loadSlots();
      });
      nav.append(
        earlier,
        el(
          "span",
          "text-sm",
          `${dayLabel(state.from)} – ${dayLabel(addDays(state.from, DAYS_SHOWN - 1))}`,
        ),
        later,
      );
      times.append(
        el("p", "font-semibold", service.arrivalWindow ? texts.chooseWindow : texts.chooseTime),
      );
      if (!earlier.disabled || !later.disabled) times.append(nav);
      if (!state.days) times.append(el("p", "text-muted", texts.loading));
      else if (state.days.every((d) => d.slots.length + d.full.length === 0))
        times.append(el("p", "text-muted", texts.noTimes));
      else
        for (const day of state.days) {
          if (day.slots.length + day.full.length === 0) continue;
          const options = [
            ...day.slots.map((slot) => ({ startsAt: slot.startsAt, slot })),
            ...day.full.map((startsAt) => ({ startsAt, slot: null })),
          ].sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
          times.append(
            group(
              dayLabel(day.date),
              options.map(({ startsAt, slot }) => {
                if (!slot) {
                  const full = el("button", fullChoice);
                  full.type = "button";
                  full.disabled = true;
                  full.append(
                    el("span", "block tabular-nums", bookingTime(startsAt, service)),
                    el("span", "block text-sm", texts.fullyBooked),
                  );
                  return full;
                }
                const option = el(
                  "button",
                  `${choice} tabular-nums`,
                  bookingTime(slot.startsAt, service),
                );
                option.type = "button";
                option.setAttribute("aria-pressed", String(slot.startsAt === state.slot?.startsAt));
                option.addEventListener("click", () => {
                  if (state.slot !== slot) state.submissionId = crypto.randomUUID();
                  state.slot = slot;
                  say("");
                  render();
                  form.querySelector<HTMLInputElement>("input:not([type=hidden])")?.focus();
                });
                return option;
              }),
            ),
          );
        }
      parts.push(times);
      if (state.slot) {
        const employee = info.employees.find(
          (e) => e.id === (state.employeeId || state.slot?.employeeIds[0]),
        );
        const withEmployee =
          employee && !service.arrivalWindow ? ` · ${texts.with} ${employee.name}` : "";
        parts.push(
          el(
            "p",
            "rounded-box bg-primary/10 px-4 py-3 font-medium",
            `${service.name} · ${when(state.slot.startsAt, service)}${withEmployee}`,
          ),
        );
      }
    }
    steps.replaceChildren(...parts);
    form.hidden = !state.slot && !preview;
  };

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const { service, slot } = state;
    if (preview) {
      say(texts.previewNotSent);
      return;
    }
    if (!service || !slot || submit?.disabled) return;
    const body = new URLSearchParams();
    for (const [name, value] of new FormData(form))
      if (typeof value === "string") body.append(name, value);
    body.set("serviceId", service.id);
    body.set("startsAt", slot.startsAt);
    body.set("submissionId", state.submissionId);
    if (service.arrivalWindow) body.set("windowMinutes", String(service.durationMinutes));
    if (state.employeeId) body.set("employeeId", state.employeeId);
    say(service.confirmation === "manual" ? texts.sendingRequest : texts.sending);
    steps.inert = true;
    if (submit) submit.disabled = true;
    const response = await post("", body).catch(() => null);
    const answer = (await response?.json().catch(() => null)) as
      | ({ ok: true; status: string } & BookingTiming)
      | { ok: false; code: string }
      | null;
    steps.inert = false;
    if (submit) submit.disabled = false;
    (window as { turnstile?: { reset(): void } }).turnstile?.reset();
    if (answer?.ok) {
      request++;
      steps.replaceChildren();
      if (answer.arrivalWindow) steps.append(el("p", "font-medium", when(answer.startsAt, answer)));
      state.slot = null;
      form.hidden = true;
      say(answer.status === "requested" ? texts.requested : texts.confirmed);
      return;
    }
    if (answer?.code === "slot_taken") {
      say(texts.slotTaken);
      state.slot = null;
      form.hidden = true;
      steps.replaceChildren();
      void loadInfo(service.id);
      return;
    }
    say(texts.failed);
  });

  async function loadInfo(previousId?: string) {
    const response = await fetch(endpoint, {
      cache: "no-store",
      headers: { Accept: "application/json" },
    }).catch(() => null);
    const answer = response?.ok ? ((await response.json()) as Info) : null;
    if (!answer?.open || answer.services.length === 0) {
      if (previousId) say(texts.failed);
      else showClosed(answer !== null);
      return;
    }
    info = answer;
    show();
    state.service =
      (answer.services.length === 1
        ? answer.services[0]
        : answer.services.find((s) => s.id === previousId)) ?? null;
    if (
      !answer.employees.some(
        (e) => e.id === state.employeeId && e.serviceIds.includes(state.service?.id ?? ""),
      )
    )
      state.employeeId = "";
    if (state.service) {
      void loadSlots();
    } else render();
  }
  void loadInfo();
}

for (const root of document.querySelectorAll<HTMLElement>("[data-forge-booking]")) setUp(root);
