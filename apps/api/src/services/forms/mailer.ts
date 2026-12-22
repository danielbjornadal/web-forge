import { createTransport } from "nodemailer";

export type MailMessage = {
  to: string;
  replyTo?: string;
  subject: string;
  text: string;
  html: string;
};

/** Sends e-mail; `id` is the same each time one e-mail is tried. Tests pass one that keeps the messages. */
export interface Mailer {
  send(message: MailMessage & { id: string }): Promise<void>;
}

/** The code of a failed send, for logs and `last_error`: never an address or content. */
export function mailErrorCode(error: unknown): string {
  const { code, responseCode, command } = (error ?? {}) as {
    code?: unknown;
    responseCode?: unknown;
    command?: unknown;
  };
  const parts = [typeof code === "string" ? code : "error"];
  if (typeof responseCode === "number") parts.push(String(responseCode));
  // The server refused this recipient or this message, not the forge.
  if (command === "RCPT TO") parts.push("RCPT");
  if (command === "DATA") parts.push("DATA");
  return parts.join(" ");
}

/**
 * E-mail through the SMTP server of `url` (`smtp://user:pass@host:587`, `smtps://…:465`),
 * from `from` (`Web Forge <no-reply@example.com>`).
 */
export function smtpMailer(url: string, from: string): Mailer & { close(): void } {
  const transport = createTransport({
    url,
    connectionTimeout: 5_000,
    greetingTimeout: 5_000,
    socketTimeout: 15_000,
  });
  const domain = /@([^\s@<>]+)>?$/.exec(from)?.[1] ?? "localhost";
  return {
    async send({ id, ...message }) {
      // Mail programs show one e-mail of those with the same id, should a send be repeated.
      await transport.sendMail({ from, messageId: `<${id}@${domain}>`, ...message });
    },
    close: () => transport.close(),
  };
}
