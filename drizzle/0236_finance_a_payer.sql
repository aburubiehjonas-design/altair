ALTER TABLE "pennylane_records" ADD COLUMN "pay_decision" text;--> statement-breakpoint
ALTER TABLE "pennylane_records" ADD COLUMN "pay_decision_reason" text;--> statement-breakpoint
ALTER TABLE "pennylane_records" ADD COLUMN "pay_decision_by" uuid;--> statement-breakpoint
ALTER TABLE "pennylane_records" ADD COLUMN "pay_decision_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "pennylane_records" ADD CONSTRAINT "pennylane_records_pay_decision_by_users_id_fk" FOREIGN KEY ("pay_decision_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pennylane_records" ADD CONSTRAINT "pennylane_records_pay_decision_ck" CHECK ("pennylane_records"."pay_decision" IS NULL OR "pennylane_records"."pay_decision" IN ('pay', 'hold'));