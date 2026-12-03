ALTER TABLE "site_invites" ADD COLUMN "roles" text[];--> statement-breakpoint
ALTER TABLE "site_members" ADD COLUMN "roles" text[];--> statement-breakpoint
UPDATE "site_members" SET "roles" = array["role"] WHERE "roles" IS NULL;--> statement-breakpoint
UPDATE "site_invites" SET "roles" = array["role"] WHERE "roles" IS NULL;--> statement-breakpoint
ALTER TABLE "site_invites" ALTER COLUMN "roles" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "site_members" ALTER COLUMN "roles" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "site_invites" DROP CONSTRAINT "site_invites_role_check";--> statement-breakpoint
ALTER TABLE "site_members" DROP CONSTRAINT "site_members_role_check";--> statement-breakpoint
ALTER TABLE "site_invites" ALTER COLUMN "role" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "site_members" ALTER COLUMN "role" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "site_invites" ADD CONSTRAINT "site_invites_roles_check" CHECK (cardinality("site_invites"."roles") > 0 and "site_invites"."roles" <@ array['owner', 'editor', 'staff']::text[]);--> statement-breakpoint
ALTER TABLE "site_members" ADD CONSTRAINT "site_members_roles_check" CHECK (cardinality("site_members"."roles") > 0 and "site_members"."roles" <@ array['owner', 'editor', 'staff']::text[]);
