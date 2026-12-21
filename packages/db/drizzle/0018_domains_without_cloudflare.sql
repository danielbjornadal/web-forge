ALTER TABLE "domains" DROP CONSTRAINT "domains_kind_check";--> statement-breakpoint
UPDATE "domains" SET "kind" = 'custom' WHERE "kind" = 'zone';--> statement-breakpoint
UPDATE "domains" SET "verification" = jsonb_set("verification", '{records}', (SELECT coalesce(jsonb_agg("record"), '[]'::jsonb) FROM jsonb_array_elements("verification"->'records') AS "record" WHERE "record"->>'purpose' <> 'certificate')) WHERE jsonb_typeof("verification"->'records') = 'array';--> statement-breakpoint
ALTER TABLE "domains" DROP COLUMN "cloudflare_id";--> statement-breakpoint
ALTER TABLE "domains" ADD CONSTRAINT "domains_kind_check" CHECK ("domains"."kind" in ('preview', 'custom', 'external'));
