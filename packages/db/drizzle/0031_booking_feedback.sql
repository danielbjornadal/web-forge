CREATE TABLE "booking_feedback" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"site_id" uuid NOT NULL,
	"booking_id" uuid NOT NULL,
	"rating" integer NOT NULL,
	"comment" text,
	"display_name" text,
	"status" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "booking_feedback_booking_id_unique" UNIQUE("booking_id"),
	CONSTRAINT "booking_feedback_rating_check" CHECK ("booking_feedback"."rating" between 1 and 5),
	CONSTRAINT "booking_feedback_status_check" CHECK ("booking_feedback"."status" in ('private', 'pending', 'published', 'hidden')),
	CONSTRAINT "booking_feedback_comment_check" CHECK ("booking_feedback"."status" = 'private' or "booking_feedback"."comment" is not null)
);
--> statement-breakpoint
ALTER TABLE "booking_settings" ADD COLUMN "feedback_since" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "booking_settings" ADD COLUMN "feedback_delay_hours" integer DEFAULT 24 NOT NULL;--> statement-breakpoint
ALTER TABLE "booking_settings" ADD COLUMN "feedback_auto_publish" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "ask_feedback" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "feedback_sent_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "feedback_opt_out" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "booking_feedback" ADD CONSTRAINT "booking_feedback_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_feedback" ADD CONSTRAINT "booking_feedback_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "booking_feedback_site_status_idx" ON "booking_feedback" USING btree ("site_id","status","created_at");--> statement-breakpoint
CREATE INDEX "bookings_unasked_ends_idx" ON "bookings" USING btree ("ends_at") WHERE "bookings"."feedback_sent_at" is null;