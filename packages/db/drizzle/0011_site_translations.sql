CREATE TABLE "site_translations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"site_id" uuid NOT NULL,
	"locale" text NOT NULL,
	"texts" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"paths" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "site_translations_site_locale_unique" UNIQUE("site_id","locale")
);
--> statement-breakpoint
ALTER TABLE "site_translations" ADD CONSTRAINT "site_translations_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE cascade ON UPDATE no action;