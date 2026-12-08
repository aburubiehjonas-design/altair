ALTER TABLE "employer_signatures" ALTER COLUMN "png" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "employee_signatures" ADD COLUMN "initials" text;--> statement-breakpoint
ALTER TABLE "employer_signatures" ADD COLUMN "initials" text;--> statement-breakpoint
ALTER TABLE "employer_signatures" ADD COLUMN "stamp" "bytea";--> statement-breakpoint
ALTER TABLE "employer_signatures" ADD COLUMN "stamp_mime" text;--> statement-breakpoint
ALTER TABLE "employer_signatures" ADD CONSTRAINT "employer_signatures_stamp_ck" CHECK ("employer_signatures"."stamp" IS NULL OR (octet_length("employer_signatures"."stamp") <= 307200 AND "employer_signatures"."stamp_mime" IN ('image/png', 'image/jpeg')));