CREATE TABLE "shift_swaps" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"shift_id" uuid,
	"from_employee_id" uuid NOT NULL,
	"to_employee_id" uuid NOT NULL,
	"counter_shift_id" uuid,
	"shift_snapshot" text NOT NULL,
	"counter_snapshot" text,
	"message" text,
	"status" text DEFAULT 'attente_collegue' NOT NULL,
	"colleague_answered_at" timestamp with time zone,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"decision_note" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "shift_swaps_status_ck" CHECK ("shift_swaps"."status" IN ('attente_collegue', 'attente_responsable', 'acceptee', 'refusee', 'annulee', 'expiree')),
	CONSTRAINT "shift_swaps_people_ck" CHECK ("shift_swaps"."from_employee_id" <> "shift_swaps"."to_employee_id")
);
--> statement-breakpoint
ALTER TABLE "clock_events" DROP CONSTRAINT "clock_events_source_ck";--> statement-breakpoint
ALTER TABLE "clock_events" ADD COLUMN "geo_distance_m" integer;--> statement-breakpoint
ALTER TABLE "clock_events" ADD COLUMN "geo_accuracy_m" integer;--> statement-breakpoint
ALTER TABLE "clock_qr_settings" ADD COLUMN "phone_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "clock_qr_settings" ADD COLUMN "geo_lat" numeric(9, 6);--> statement-breakpoint
ALTER TABLE "clock_qr_settings" ADD COLUMN "geo_lng" numeric(9, 6);--> statement-breakpoint
ALTER TABLE "clock_qr_settings" ADD COLUMN "geo_radius_m" integer;--> statement-breakpoint
ALTER TABLE "clock_qr_settings" ADD COLUMN "auto_apply" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "clock_qr_settings" ADD COLUMN "auto_apply_by" uuid;--> statement-breakpoint
ALTER TABLE "clock_qr_settings" ADD COLUMN "auto_applied_day" date;--> statement-breakpoint
ALTER TABLE "shift_swaps" ADD CONSTRAINT "shift_swaps_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shift_swaps" ADD CONSTRAINT "shift_swaps_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shift_swaps" ADD CONSTRAINT "shift_swaps_shift_id_shifts_id_fk" FOREIGN KEY ("shift_id") REFERENCES "public"."shifts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shift_swaps" ADD CONSTRAINT "shift_swaps_from_employee_id_employees_id_fk" FOREIGN KEY ("from_employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shift_swaps" ADD CONSTRAINT "shift_swaps_to_employee_id_employees_id_fk" FOREIGN KEY ("to_employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shift_swaps" ADD CONSTRAINT "shift_swaps_counter_shift_id_shifts_id_fk" FOREIGN KEY ("counter_shift_id") REFERENCES "public"."shifts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shift_swaps" ADD CONSTRAINT "shift_swaps_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shift_swaps" ADD CONSTRAINT "shift_swaps_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "shift_swaps_est_status_idx" ON "shift_swaps" USING btree ("establishment_id","status");--> statement-breakpoint
CREATE INDEX "shift_swaps_from_idx" ON "shift_swaps" USING btree ("from_employee_id");--> statement-breakpoint
CREATE INDEX "shift_swaps_to_idx" ON "shift_swaps" USING btree ("to_employee_id");--> statement-breakpoint
ALTER TABLE "clock_qr_settings" ADD CONSTRAINT "clock_qr_settings_auto_apply_by_users_id_fk" FOREIGN KEY ("auto_apply_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clock_events" ADD CONSTRAINT "clock_events_source_ck" CHECK ("clock_events"."source" IN ('borne', 'manuel', 'hors_ligne', 'qr', 'telephone'));