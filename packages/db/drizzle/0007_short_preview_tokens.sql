ALTER TABLE "sites" DROP CONSTRAINT "sites_preview_token_unique";--> statement-breakpoint
-- A new random token of 8 base32 characters per site, from bytes of a version 4 UUID
-- that hold no version or variant bits. The reference to "sites" makes the subquery
-- run once per row.
UPDATE "sites" SET "preview_token" = (
  SELECT string_agg(substr('abcdefghijklmnopqrstuvwxyz234567', (get_byte(r.bytes, i) & 31) + 1, 1), '' ORDER BY i)
  FROM (SELECT decode(replace(gen_random_uuid()::text, '-', ''), 'hex') AS bytes WHERE "sites"."id" IS NOT NULL) AS r,
    unnest(ARRAY[0, 1, 2, 3, 4, 5, 10, 11]) AS i
);