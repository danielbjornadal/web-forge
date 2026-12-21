ALTER TABLE "booking_services" ADD COLUMN "arrival_window_capacity" integer;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "arrival_window" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "address" text;--> statement-breakpoint
ALTER TABLE "booking_services" ADD CONSTRAINT "booking_services_capacity" CHECK ("booking_services"."arrival_window_capacity" between 1 and 50);