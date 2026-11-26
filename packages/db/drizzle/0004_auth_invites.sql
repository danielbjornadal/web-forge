CREATE TABLE "site_invites" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"site_id" uuid NOT NULL,
	"email" text NOT NULL,
	"role" text NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"accepted_at" timestamp with time zone,
	"accepted_by" uuid,
	"revoked_at" timestamp with time zone,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "site_invites_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "site_invites_role_check" CHECK ("site_invites"."role" in ('owner', 'editor')),
	CONSTRAINT "site_invites_email_lowercase" CHECK ("site_invites"."email" = lower("site_invites"."email"))
);
--> statement-breakpoint
ALTER TABLE "claim_links" ADD COLUMN "used_by" uuid;--> statement-breakpoint
ALTER TABLE "claim_links" ADD COLUMN "revoked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "site_invites" ADD CONSTRAINT "site_invites_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_invites" ADD CONSTRAINT "site_invites_accepted_by_users_id_fk" FOREIGN KEY ("accepted_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "site_invites_site_idx" ON "site_invites" USING btree ("site_id");--> statement-breakpoint
ALTER TABLE "claim_links" ADD CONSTRAINT "claim_links_used_by_users_id_fk" FOREIGN KEY ("used_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;