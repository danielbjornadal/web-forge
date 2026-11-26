import { createTransport } from "nodemailer";

export type MailMessage = {
  to: string;
  replyTo?: string;
  subject: string;
  text: string;
  html: string;
};

/** Sends e-mail. Tests pass one that keeps the messages. */
export interface Mailer {
  send(message: MailMessage): Promise<void>;
}

/** The code of a failed send, for logs and the submission's `mail_error`: never an address or content. */
export function mailErrorCode(error: unknown): string {
  const { code, responseCode } = (error ?? {}) as { code?: unknown; responseCode?: unknown };
  const parts = [typeof code === "string" ? code : "error"];
  if (typeof responseCode === "number") parts.push(String(responseCode));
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
  return {
    async send(message) {
      await transport.sendMail({ from, ...message });
    },
    close: () => transport.close(),
  };
}
