import { parseArgs } from "node:util";
import { loadConfig, loadConfigOrExit } from "@forge/config";
import { createDb, loadDbConfig } from "@forge/db";
import { createS3Client } from "@forge/storage";
import { pino } from "pino";
import { ZodError, z } from "zod";
import {
  createApiKey,
  createWorkspace,
  findWorkspaceBySlug,
  listApiKeys,
  revokeApiKey,
} from "../auth/api-keys";
import { type Actor, type Scope, scopes } from "../auth/principal";
import { bookingLinkSecret, loadApiConfig, loadDomainConfig } from "../config";
import { AppError } from "../errors";
import { purgeCustomers, sendBookingReminders } from "../services/bookings/jobs";
import { createClaimLink } from "../services/claims";
import { cloudflareCustomHostnames } from "../services/cloudflare";
import { cloudflareManagedDns } from "../services/cloudflare-dns";
import { systemClock } from "../services/deps";
import { dnsTxtResolver, refreshDomainsExclusively } from "../services/domains";
import { smtpMailer } from "../services/forms/mailer";
import { purgeFormSubmissions } from "../services/forms/retention";
import { s3MediaStorage } from "../services/media/storage";
import { captureMissingThumbnails } from "../services/thumbnails";

const usage = `Usage: npm run forge -w @forge/api -- <command>

Commands:
  create-workspace <slug> <name>
  create-key --workspace <slug> --name <name> --scopes <scope,scope> [--site <siteId>]
  list-keys --workspace <slug>
  revoke-key <id>
  create-claim-link --site <siteId> [--email <address>] [--ttl-days <1-30>]
  purge-form-submissions
  purge-customers
  send-booking-reminders
  refresh-domains
  capture-thumbnails

Scopes: ${scopes.join(", ")}`;

const actor: Actor = { kind: "system", name: "cli" };

const studioSchema = z.object({
  STUDIO_URL: z.url({ protocol: /^https?$/ }).default("http://localhost:5173"),
});

const retentionSchema = z.object({
  FORMS_RETENTION_DAYS: z.coerce.number().int().min(1).max(3650).default(180),
});

const customerRetentionSchema = z.object({
  BOOKINGS_RETENTION_DAYS: z.coerce.number().int().min(30).max(3650).default(730),
});

const reminderSchema = z.object({
  SMTP_URL: z.url({ protocol: /^smtps?$/ }),
  MAIL_FROM: z.string().min(1).max(200),
  SESSION_SECRET: z.string().min(32),
  SITES_BASE_URL: z.url({ protocol: /^https?$/ }).default("http://localhost:3200"),
});

class UsageError extends Error {}

async function main(argv: string[]): Promise<void> {
  const [command, ...rest] = argv;
  const { values, positionals } = parseArgs({
    args: rest,
    allowPositionals: true,
    options: {
      workspace: { type: "string" },
      name: { type: "string" },
      scopes: { type: "string" },
      site: { type: "string" },
      email: { type: "string" },
      "ttl-days": { type: "string" },
    },
  });
  if (!command || command === "help" || command === "--help") {
    console.log(usage);
    return;
  }

  const { databaseUrl } = loadConfigOrExit(() => loadDbConfig());
  const { db, close } = createDb(databaseUrl, { max: 2 });
  try {
    const workspace = async () => {
      if (!values.workspace) throw new UsageError("--workspace is required");
      const row = await findWorkspaceBySlug(db, values.workspace);
      if (!row) throw new UsageError(`No workspace ${values.workspace}`);
      return row;
    };
    switch (command) {
      case "create-workspace": {
        const [slug, ...name] = positionals;
        if (!slug || name.length === 0) throw new UsageError("create-workspace <slug> <name>");
        const row = await createWorkspace(db, actor, { slug, name: name.join(" ") });
        console.log(JSON.stringify({ id: row.id, slug: row.slug, name: row.name }, null, 2));
        return;
      }
      case "create-key": {
        const ws = await workspace();
        if (!values.name) throw new UsageError("--name is required");
        if (!values.scopes) throw new UsageError("--scopes is required");
        const { apiKey, secret } = await createApiKey(db, actor, {
          workspaceId: ws.id,
          name: values.name,
          scopes: values.scopes.split(",").map((s) => s.trim()) as Scope[],
          siteId: values.site ?? null,
        });
        console.error(
          "The key is shown once and cannot be read again. Store it now, in a secret manager.",
        );
        console.log(secret);
        console.error(JSON.stringify(apiKey, null, 2));
        return;
      }
      case "list-keys": {
        const ws = await workspace();
        console.log(JSON.stringify(await listApiKeys(db, ws.id), null, 2));
        return;
      }
      case "revoke-key": {
        const [id] = positionals;
        if (!id) throw new UsageError("revoke-key <id>");
        console.log(JSON.stringify(await revokeApiKey(db, actor, id), null, 2));
        return;
      }
      case "create-claim-link": {
        if (!values.site) throw new UsageError("--site is required");
        const ttlDays = values["ttl-days"] === undefined ? undefined : Number(values["ttl-days"]);
        if (ttlDays !== undefined && !Number.isInteger(ttlDays))
          throw new UsageError("--ttl-days must be a whole number");
        const { STUDIO_URL } = loadConfigOrExit(() => loadConfig(studioSchema));
        const { url, claimLink } = await createClaimLink(
          { db, clock: systemClock, studio: { url: STUDIO_URL.replace(/\/+$/, "") } },
          actor,
          values.site,
          {
            ...(values.email ? { email: values.email } : {}),
            ...(ttlDays !== undefined ? { ttlDays } : {}),
          },
        );
        console.error(
          "The link is shown once and cannot be read again. It works once; older unused links of the site stop working.",
        );
        console.log(url);
        console.error(JSON.stringify(claimLink, null, 2));
        return;
      }
      case "purge-form-submissions": {
        const { FORMS_RETENTION_DAYS } = loadConfigOrExit(() => loadConfig(retentionSchema));
        const result = await purgeFormSubmissions(db, {
          retentionDays: FORMS_RETENTION_DAYS,
          now: systemClock.now(),
          actor,
        });
        console.log(JSON.stringify({ ...result, retentionDays: FORMS_RETENTION_DAYS }, null, 2));
        return;
      }
      case "purge-customers": {
        const { BOOKINGS_RETENTION_DAYS } = loadConfigOrExit(() =>
          loadConfig(customerRetentionSchema),
        );
        const result = await purgeCustomers(db, {
          retentionDays: BOOKINGS_RETENTION_DAYS,
          now: systemClock.now(),
          actor,
        });
        console.log(JSON.stringify({ ...result, retentionDays: BOOKINGS_RETENTION_DAYS }, null, 2));
        return;
      }
      case "send-booking-reminders": {
        const mail = loadConfigOrExit(() => loadConfig(reminderSchema));
        const mailer = smtpMailer(mail.SMTP_URL, mail.MAIL_FROM);
        try {
          const result = await sendBookingReminders(
            {
              db,
              mailer,
              logger: pino({ level: "warn" }, pino.destination(2)),
              bookings: {
                sitesBaseUrl: mail.SITES_BASE_URL.replace(/\/+$/, ""),
                linkSecret: bookingLinkSecret(mail.SESSION_SECRET),
              },
            },
            systemClock.now(),
          );
          console.log(JSON.stringify(result, null, 2));
        } finally {
          mailer.close();
        }
        return;
      }
      case "refresh-domains": {
        const { cloudflare, managedDns } = loadConfigOrExit(() => loadDomainConfig());
        if (!cloudflare && !managedDns)
          throw new UsageError(
            "Set CLOUDFLARE_API_TOKEN, CLOUDFLARE_ZONE_ID and CLOUDFLARE_CNAME_TARGET, or CLOUDFLARE_DNS_API_TOKEN and CLOUDFLARE_DNS_TARGET, first",
          );
        const summary = await refreshDomainsExclusively(
          {
            db,
            clock: systemClock,
            logger: pino({ level: "warn" }, pino.destination(2)),
            domains: {
              reservedDomains: [],
              cloudflare: cloudflare ? cloudflareCustomHostnames(cloudflare) : null,
              managedDns: managedDns ? cloudflareManagedDns(managedDns) : null,
              resolveTxt: dnsTxtResolver(),
            },
          },
          { force: true, actor },
        );
        if (!summary) {
          console.error("Another process is checking the domains right now; try again shortly.");
          process.exitCode = 1;
          return;
        }
        console.log(JSON.stringify(summary, null, 2));
        return;
      }
      case "capture-thumbnails": {
        const config = loadConfigOrExit(() => loadApiConfig());
        if (!config.screenshot) throw new UsageError("Set SCREENSHOT_TOKEN first");
        const s3 = createS3Client(config.s3);
        try {
          const result = await captureMissingThumbnails({
            db,
            storage: s3MediaStorage(s3, config.s3.bucket),
            logger: pino({ level: "warn" }, pino.destination(2)),
            clock: systemClock,
            preview: config.preview,
            screenshot: config.screenshot,
          });
          console.log(JSON.stringify(result, null, 2));
        } finally {
          s3.destroy();
        }
        return;
      }
      default:
        throw new UsageError(`Unknown command ${command}`);
    }
  } finally {
    await close();
  }
}

main(process.argv.slice(2)).catch((error: unknown) => {
  if (error instanceof UsageError) console.error(`${error.message}\n\n${usage}`);
  else if (error instanceof AppError) console.error(`${error.message}`);
  else if (error instanceof ZodError)
    console.error(error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("\n"));
  else console.error(error);
  process.exitCode = 1;
});
