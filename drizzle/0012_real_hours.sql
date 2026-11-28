ALTER TABLE "planning_weeks" ADD COLUMN "sales_forecast_ht" numeric(19, 4);--> statement-breakpoint
ALTER TABLE "planning_weeks" ADD COLUMN "hours_budget" numeric(8, 2);--> statement-breakpoint
ALTER TABLE "shifts" ADD COLUMN "actual_start" text;--> statement-breakpoint
ALTER TABLE "shifts" ADD COLUMN "actual_end" text;--> statement-breakpoint
ALTER TABLE "shifts" ADD COLUMN "actual_break_minutes" integer;--> statement-breakpoint
ALTER TABLE "shifts" ADD COLUMN "meals" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "shifts" ADD COLUMN "no_show" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "shifts" ADD COLUMN "validated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "shifts" ADD COLUMN "validated_by" uuid;--> statement-breakpoint
ALTER TABLE "shifts" ADD CONSTRAINT "shifts_validated_by_users_id_fk" FOREIGN KEY ("validated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shifts" ADD CONSTRAINT "shifts_meals_ck" CHECK ("shifts"."meals" >= 0 AND "shifts"."meals" <= 3);