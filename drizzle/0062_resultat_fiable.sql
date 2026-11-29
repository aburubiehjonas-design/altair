ALTER TABLE "expense_entries" ADD COLUMN "double_count_decision" text;--> statement-breakpoint
ALTER TABLE "expense_entries" ADD COLUMN "double_count_decided_by" uuid;--> statement-breakpoint
ALTER TABLE "expense_entries" ADD COLUMN "double_count_decided_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "expense_entries" ADD CONSTRAINT "expense_entries_double_count_decided_by_users_id_fk" FOREIGN KEY ("double_count_decided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expense_entries" ADD CONSTRAINT "expense_double_count_ck" CHECK ("expense_entries"."double_count_decision" IS NULL OR "expense_entries"."double_count_decision" IN ('keep', 'exclude'));