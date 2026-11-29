ALTER TABLE "establishments" ADD COLUMN "idcc" text;--> statement-breakpoint
ALTER TABLE "expense_entries" ADD COLUMN "recurrence" text DEFAULT 'none' NOT NULL;--> statement-breakpoint
ALTER TABLE "expense_entries" ADD COLUMN "recurrence_until" date;--> statement-breakpoint
ALTER TABLE "expense_entries" ADD CONSTRAINT "expenses_recurrence_ck" CHECK ("expense_entries"."recurrence" IN ('none', 'monthly', 'quarterly', 'yearly'));--> statement-breakpoint
ALTER TABLE "expense_entries" ADD CONSTRAINT "expenses_recurrence_until_ck" CHECK ("expense_entries"."recurrence_until" IS NULL OR ("expense_entries"."recurrence" <> 'none' AND "expense_entries"."recurrence_until" >= "expense_entries"."period_start"));--> statement-breakpoint
-- Code APE au format officiel NN.NNL (ex. 5610A devient 56.10A).
UPDATE "establishments" SET "ape_code" = substr("ape_code", 1, 2) || '.' || substr("ape_code", 3) WHERE "ape_code" ~ '^[0-9]{4}[A-Z]$';
