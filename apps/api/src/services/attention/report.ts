import { osloDateOf, osloMinutesOf } from "@forge/schema";
import type { ServiceDeps } from "../deps";
import type { MailMessage } from "../forms/mailer";
import { osloDateTime } from "../forms/message";
import { queueMail } from "../mail/queue";
import { type AttentionItem, listAttention } from "./attention";
import { checkDomainHealth, type HealthDeps } from "./domain-health";

/** The daily e-mail goes out from this hour, Norwegian time. */
const REPORT_HOUR = 7;
const INTERVAL_MS = 10 * 60_000;
const LOCK = "forge:attention";

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function line(item: AttentionItem, studioUrl: string): { text: string; link?: string } {
  const link = (screen = "") =>
    item.site ? { link: `${studioUrl}/sites/${item.site.id}${screen}` } : {};
  const name = item.site?.name.replace(/\s+/g, " ") ?? "Web Forge";
  switch (item.kind) {
    case "hidden":
      return {
        text: `${name}: ${item.hostname} is hidden from search engines, because the site is not live.`,
        ...link("/domains"),
      };
    case "unreachable": {
      const why = item.reason.startsWith("http_")
        ? `answers with the error ${item.reason.slice(5)}`
        : item.reason === "other_site"
          ? "does not show the site"
          : "does not answer";
      const since = osloDateTime(new Date(item.since), "en-GB");
      return { text: `${name}: ${item.hostname} ${why}, since ${since}.`, ...link("/domains") };
    }
    case "mail": {
      const parts = [
        ...(item.failed > 0 ? [`${plural(item.failed, "e-mail", "e-mails")} not sent`] : []),
        ...(item.retrying > 0
          ? [`${plural(item.retrying, "e-mail", "e-mails")} being tried again`]
          : []),
      ];
      return { text: `${name}: ${parts.join(", ")}.`, ...link() };
    }
    case "job":
      return {
        text: `${name}: the job ${item.name} has not succeeded since ${osloDateTime(new Date(item.since), "en-GB")}.`,
      };
    case "requests":
      return {
        text: `${name}: ${plural(item.waiting, "booking request has", "booking requests have")} waited for an answer since ${osloDateTime(new Date(item.since), "en-GB")}.`,
        ...link("/bookings"),
      };
  }
}

const escapeHtml = (value: string) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

/** The daily e-mail to the platform admins about the sites that need attention. */
export function attentionMail(to: string, items: AttentionItem[], studioUrl: string): MailMessage {
  const lines = items.map((item) => line(item, studioUrl));
  const all = `${studioUrl}/attention`;
  return {
    to,
    subject: `Web Forge: ${plural(items.length, "thing needs", "things need")} attention`,
    text: [
      ...lines.map(({ text, link }) => (link ? `- ${text}\n  ${link}` : `- ${text}`)),
      "",
      `All of it in the Studio: ${all}`,
    ].join("\n"),
    html: [
      '<div style="font-family:system-ui,sans-serif;font-size:16px;line-height:1.5;color:#1b1f24"><ul>',
      ...lines.map(
        ({ text, link }) =>
          `<li>${escapeHtml(text)}${link ? ` <a href="${escapeHtml(link)}">Open</a>` : ""}</li>`,
      ),
      `</ul><p><a href="${escapeHtml(all)}">All of it in the Studio</a></p></div>`,
    ].join(""),
  };
}

export type ReportDeps = Pick<ServiceDeps, "db" | "clock" | "mail" | "studio"> & {
  /** The platform admins' addresses. */
  recipients: readonly string[];
};

/** Queues the day's e-mail once, from the report hour on, when something needs attention. */
export async function queueAttentionReport(deps: ReportDeps): Promise<void> {
  const now = deps.clock.now();
  if (deps.recipients.length === 0 || osloMinutesOf(now) < REPORT_HOUR * 60) return;
  const items = await listAttention(deps.db, now);
  if (items.length === 0) return;
  const message = attentionMail(deps.recipients.join(", "), items, deps.studio.url);
  const dedupeKey = `attention:${osloDateOf(now)}`;
  await queueMail(deps.db, [{ audience: "operator", message, dedupeKey }], now);
  deps.mail.wake();
}

/**
 * Checks the sites' domains and sends the day's report every ten minutes, in one process at a
 * time. Returns a function that stops it.
 */
export function scheduleAttention(deps: HealthDeps & ReportDeps): () => void {
  const run = async () => {
    const connection = await deps.db.$client.reserve();
    try {
      const [row] = await connection<{ locked: boolean }[]>`
        select pg_try_advisory_lock(hashtext(${LOCK})) as locked`;
      if (!row?.locked) return;
      try {
        await checkDomainHealth(deps);
        await queueAttentionReport(deps);
      } finally {
        await connection`select pg_advisory_unlock(hashtext(${LOCK}))`;
      }
    } finally {
      connection.release();
    }
  };
  let running = false;
  const tick = () => {
    if (running) return;
    running = true;
    run()
      .catch((err: unknown) =>
        deps.logger.error({ err }, "Looking for what needs attention failed"),
      )
      .finally(() => {
        running = false;
      });
  };
  const first = setTimeout(tick, 60_000);
  const timer = setInterval(tick, INTERVAL_MS);
  first.unref();
  timer.unref();
  return () => {
    clearTimeout(first);
    clearInterval(timer);
  };
}
