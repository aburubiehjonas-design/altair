ALTER TABLE "pennylane_records" ADD COLUMN "file_lines" jsonb;--> statement-breakpoint
ALTER TABLE "pennylane_records" ADD COLUMN "file_source" text;--> statement-breakpoint
ALTER TABLE "pennylane_records" ADD COLUMN "file_read_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "pennylane_records" ADD COLUMN "delivery_fee_ht" numeric(19, 4);