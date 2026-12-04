ALTER TABLE "domains" DROP CONSTRAINT "domains_kind_check";--> statement-breakpoint
ALTER TABLE "domains" ADD CONSTRAINT "domains_kind_check" CHECK ("domains"."kind" in ('preview', 'custom', 'zone'));