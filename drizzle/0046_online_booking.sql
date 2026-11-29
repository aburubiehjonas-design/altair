ALTER TABLE "reservation_settings" ADD COLUMN "online_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "reservation_settings" ADD COLUMN "online_token" text;--> statement-breakpoint
ALTER TABLE "reservation_settings" ADD COLUMN "online_by" uuid;--> statement-breakpoint
ALTER TABLE "reservation_settings" ADD COLUMN "online_max_covers" integer DEFAULT 8 NOT NULL;--> statement-breakpoint
ALTER TABLE "reservation_settings" ADD COLUMN "online_auto_confirm" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "reservation_settings" ADD COLUMN "online_lead_minutes" integer DEFAULT 120 NOT NULL;--> statement-breakpoint
ALTER TABLE "reservation_settings" ADD COLUMN "online_days" integer DEFAULT 60 NOT NULL;--> statement-breakpoint
ALTER TABLE "reservation_settings" ADD COLUMN "online_message" text;--> statement-breakpoint
ALTER TABLE "reservation_settings" ADD CONSTRAINT "reservation_settings_online_by_users_id_fk" FOREIGN KEY ("online_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "reservation_settings_online_token_uq" ON "reservation_settings" USING btree ("online_token");--> statement-breakpoint
ALTER TABLE "reservation_settings" ADD CONSTRAINT "reservation_settings_online_ck" CHECK ("reservation_settings"."online_max_covers" BETWEEN 1 AND 50 AND "reservation_settings"."online_lead_minutes" BETWEEN 0 AND 2880 AND "reservation_settings"."online_days" BETWEEN 1 AND 365);