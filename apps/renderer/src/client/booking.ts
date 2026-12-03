/*
 * The booking sections of a published page. Without this script the section tells how to
 * book by phone or e-mail; with it, the visitor chooses a service, an employee or anyone
 * free, a day and a free time, fills in the form the page holds and books. A page opened
 * from the link in a booking e-mail (`#booking=<token>`) shows that booking, with a button
 * to cancel it while that is allowed.
 */

type Texts = Record<
  | "chooseService"
  | "chooseEmployee"
  | "anyone"
  | "chooseTime"
  | "noTimes"
  | "earlier"
  | "later"
  | "loading"
  | "sending"
  | "confirmed"
  | "requested"
  | "failed"
  | "slotTaken"
  | "change"
  | "manageTitle"
  | "cancel"
  | "cancelled"
  | "cannotCancel"
  | "linkInvalid"
  | "statusConfirmed"
  | "statusRequested"
  | "statusCancelled"
  | "minutes"
  | "with",
  string
>;

type Service = {
  id: string;
  name: string;
  description: string | null;
  durationMinutes: number;
  price: string | null;
};
type Employee = { id: string; name: string; title: string | null; serviceIds: string[] };
type Info =
  | { open: false }
  | { open: true; services: Service[]; employees: Employee[]; horizonDays: number };
type Day = { date: string; slots: { startsAt: string; employeeIds: string[] }[] };
type Managed = {
  status: string;
  startsAt: string;
  serviceName: string;
  employeeName: string;
  canCancel: boolean;
};

const zone = "Europe/Oslo";
const DAYS_SHOWN = 7;

const choice =
  "rounded-theme border border-text/30 px-3 py-2 text-left hover:border-primary aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-background";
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
  timeZone: zone,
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
  const texts = JSON.parse(root.dataset.texts ?? "{}") as Texts;
  const locale = root.dataset.locale || "nb-NO";
  const norwegian = locale === "nb-NO" || locale === "nn-NO";
  const closed = root.querySelector<HTMLElement>("[data-booking-closed]");
  const app = root.querySelector<HTMLElement>("[data-booking-app]");
  const steps = root.querySelector<HTMLElement>("[data-booking-steps]");
  const form = root.querySelector<HTMLFormElement>("form[data-booking-form]");
  const status = root.querySelector<HTMLElement>("[data-booking-status]");
  if (!closed || !app || !steps || !form || !status) return;
  const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]');

  const dayFormat = new Intl.DateTimeFormat(locale, {
    timeZone: "UTC",
    weekday: "short",
    day: "numeric",
    month: norwegian ? "numeric" : "short",
  });
  const timeFormat = new Intl.DateTimeFormat("nb-NO", {
    timeZone: zone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const longDay = new Intl.DateTimeFormat(locale, {
    timeZone: zone,
    weekday: "long",
    day: "numeric",
    month: "long",
  });
  const dayLabel = (date: string) => dayFormat.format(new Date(`${date}T12:00:00Z`));
  const time = (iso: string) => timeFormat.format(new Date(iso));
  const when = (iso: string) => `${longDay.format(new Date(iso))} ${time(iso)}`;

  const show = () => {
    closed.hidden = true;
    app.hidden = false;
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

  /** The booking a link names, and cancelling it. */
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
    const statusText =
      booking.status === "confirmed"
        ? texts.statusConfirmed
        : booking.status === "requested"
          ? texts.statusRequested
          : texts.statusCancelled;
    const box = el("div", "space-y-3");
    const statusLine = el("p", "text-muted", statusText);
    box.append(
      el("h3", "text-xl font-semibold", texts.manageTitle),
      el("p", "", `${booking.serviceName} ${texts.with} ${booking.employeeName}`),
      el("p", "font-medium", when(booking.startsAt)),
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
    } else if (booking.status === "confirmed" || booking.status === "requested")
      box.append(el("p", "", texts.cannotCancel));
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
    serviceId: "",
    employeeId: "",
    from: osloDate(new Date()),
    slot: null as { startsAt: string; employeeIds: string[] } | null,
    days: null as Day[] | null,
  };
  let request = 0;

  const loadSlots = async () => {
    const mine = ++request;
    state.days = null;
    render();
    const query = new URLSearchParams({
      serviceId: state.serviceId,
      from: state.from,
      to: addDays(state.from, DAYS_SHOWN - 1),
    });
    if (state.employeeId) query.set("employeeId", state.employeeId);
    const response = await fetch(`${endpoint}/slots?${query}`, {
      headers: { Accept: "application/json" },
    }).catch(() => null);
    if (mine !== request) return;
    state.days = response?.ok ? ((await response.json()) as { days: Day[] }).days : [];
    render();
  };

  const group = (label: string, children: HTMLElement[]) => {
    const fieldset = el("fieldset", "space-y-2");
    fieldset.append(el("legend", "mb-2 font-semibold", label));
    const row = el("div", "flex flex-wrap gap-2");
    row.append(...children);
    fieldset.append(row);
    return fieldset;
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
          option.setAttribute("aria-pressed", String(service.id === state.serviceId));
          option.append(el("span", "block font-medium", service.name));
          const details = [`${service.durationMinutes} ${texts.minutes}`, service.price]
            .filter(Boolean)
            .join(" · ");
          option.append(el("span", "block text-sm opacity-80", details));
          option.addEventListener("click", () => {
            state.serviceId = service.id;
            state.employeeId = "";
            state.slot = null;
            void loadSlots();
          });
          return option;
        }),
      ),
    );
    const service = info.services.find((s) => s.id === state.serviceId);
    if (service) {
      const employees = info.employees.filter((e) => e.serviceIds.includes(service.id));
      const label = el("label", "block font-semibold", texts.chooseEmployee);
      const select = el(
        "select",
        "mt-1 block w-full rounded-theme border border-text/30 bg-background px-3 py-2.5 text-text",
      );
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
      times.append(el("p", "font-semibold", texts.chooseTime), nav);
      if (!state.days) times.append(el("p", "text-muted", texts.loading));
      else if (state.days.every((d) => d.slots.length === 0))
        times.append(el("p", "text-muted", texts.noTimes));
      else
        for (const day of state.days) {
          if (day.slots.length === 0) continue;
          times.append(
            group(
              dayLabel(day.date),
              day.slots.map((slot) => {
                const option = el("button", `${choice} tabular-nums`, time(slot.startsAt));
                option.type = "button";
                option.setAttribute("aria-pressed", String(slot.startsAt === state.slot?.startsAt));
                option.addEventListener("click", () => {
                  state.slot = slot;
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
        parts.push(
          el(
            "p",
            "rounded-box bg-primary/10 px-4 py-3 font-medium",
            `${service.name} · ${when(state.slot.startsAt)}${employee ? ` · ${texts.with} ${employee.name}` : ""}`,
          ),
        );
      }
    }
    steps.replaceChildren(...parts);
    form.hidden = !state.slot;
  };

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!state.slot) return;
    const body = new URLSearchParams();
    for (const [name, value] of new FormData(form))
      if (typeof value === "string") body.append(name, value);
    body.set("serviceId", state.serviceId);
    body.set("startsAt", state.slot.startsAt);
    if (state.employeeId) body.set("employeeId", state.employeeId);
    say(texts.sending);
    if (submit) submit.disabled = true;
    const response = await post("", body).catch(() => null);
    const answer = (await response?.json().catch(() => null)) as {
      ok?: boolean;
      status?: string;
      code?: string;
    } | null;
    if (submit) submit.disabled = false;
    (window as { turnstile?: { reset(): void } }).turnstile?.reset();
    if (answer?.ok) {
      steps.replaceChildren();
      form.hidden = true;
      say(answer.status === "requested" ? texts.requested : texts.confirmed);
      return;
    }
    if (answer?.code === "slot_taken") {
      say(texts.slotTaken);
      state.slot = null;
      void loadSlots();
      return;
    }
    say(texts.failed);
  });

  void (async () => {
    const response = await fetch(endpoint, { headers: { Accept: "application/json" } }).catch(
      () => null,
    );
    const answer = response?.ok ? ((await response.json()) as Info) : null;
    if (!answer?.open || answer.services.length === 0) return;
    info = answer;
    show();
    const only = answer.services.length === 1 ? answer.services[0] : undefined;
    if (only) {
      state.serviceId = only.id;
      void loadSlots();
    } else render();
  })();
}

for (const root of document.querySelectorAll<HTMLElement>("[data-forge-booking]")) setUp(root);
