CREATE TABLE "heartbeats" (
	"name" text PRIMARY KEY NOT NULL,
	"last_at" timestamp with time zone NOT NULL,
	"max_age_minutes" integer NOT NULL,
	CONSTRAINT "heartbeats_max_age_check" CHECK ("heartbeats"."max_age_minutes" > 0)
);
