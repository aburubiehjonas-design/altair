CREATE TABLE "marketing_calendar_settings" (
	"establishment_id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"auto_moments" boolean DEFAULT false NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "marketing_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"event_date" date NOT NULL,
	"end_date" date,
	"event_time" text,
	"detail" text,
	"offer" text,
	"lead_days" integer DEFAULT 7 NOT NULL,
	"want_poster" boolean DEFAULT true NOT NULL,
	"want_social" boolean DEFAULT true NOT NULL,
	"want_google" boolean DEFAULT true NOT NULL,
	"menu_card_id" uuid,
	"status" text DEFAULT 'a_venir' NOT NULL,
	"auto" boolean DEFAULT false NOT NULL,
	"poster_id" uuid,
	"social_poster_id" uuid,
	"google_post_id" uuid,
	"caption" text,
	"notes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"prepared_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "marketing_events_status_ck" CHECK ("marketing_events"."status" IN ('a_venir', 'pret')),
	CONSTRAINT "marketing_events_lead_ck" CHECK ("marketing_events"."lead_days" BETWEEN 0 AND 60),
	CONSTRAINT "marketing_events_end_ck" CHECK ("marketing_events"."end_date" IS NULL OR "marketing_events"."end_date" >= "marketing_events"."event_date")
);
--> statement-breakpoint
ALTER TABLE "marketing_calendar_settings" ADD CONSTRAINT "marketing_calendar_settings_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marketing_calendar_settings" ADD CONSTRAINT "marketing_calendar_settings_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marketing_calendar_settings" ADD CONSTRAINT "marketing_calendar_settings_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marketing_events" ADD CONSTRAINT "marketing_events_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marketing_events" ADD CONSTRAINT "marketing_events_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marketing_events" ADD CONSTRAINT "marketing_events_menu_card_id_menu_cards_id_fk" FOREIGN KEY ("menu_card_id") REFERENCES "public"."menu_cards"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marketing_events" ADD CONSTRAINT "marketing_events_poster_id_marketing_posters_id_fk" FOREIGN KEY ("poster_id") REFERENCES "public"."marketing_posters"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marketing_events" ADD CONSTRAINT "marketing_events_social_poster_id_marketing_posters_id_fk" FOREIGN KEY ("social_poster_id") REFERENCES "public"."marketing_posters"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marketing_events" ADD CONSTRAINT "marketing_events_google_post_id_google_posts_id_fk" FOREIGN KEY ("google_post_id") REFERENCES "public"."google_posts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marketing_events" ADD CONSTRAINT "marketing_events_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marketing_events" ADD CONSTRAINT "marketing_events_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "marketing_calendar_settings_org_idx" ON "marketing_calendar_settings" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "marketing_calendar_settings_updated_by_idx" ON "marketing_calendar_settings" USING btree ("updated_by");--> statement-breakpoint
CREATE INDEX "marketing_events_est_idx" ON "marketing_events" USING btree ("establishment_id","event_date");--> statement-breakpoint
CREATE INDEX "marketing_events_org_idx" ON "marketing_events" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "marketing_events_due_idx" ON "marketing_events" USING btree ("status","event_date");--> statement-breakpoint
CREATE INDEX "marketing_events_card_idx" ON "marketing_events" USING btree ("menu_card_id");--> statement-breakpoint
CREATE INDEX "marketing_events_poster_idx" ON "marketing_events" USING btree ("poster_id");--> statement-breakpoint
CREATE INDEX "marketing_events_social_poster_idx" ON "marketing_events" USING btree ("social_poster_id");--> statement-breakpoint
CREATE INDEX "marketing_events_google_idx" ON "marketing_events" USING btree ("google_post_id");--> statement-breakpoint
CREATE INDEX "marketing_events_created_by_idx" ON "marketing_events" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "marketing_events_updated_by_idx" ON "marketing_events" USING btree ("updated_by");--> statement-breakpoint
CREATE UNIQUE INDEX "marketing_events_moment_uq" ON "marketing_events" USING btree ("establishment_id","kind","event_date") WHERE "marketing_events"."auto";
--> statement-breakpoint
SELECT altair_enable_tenant_rls();
