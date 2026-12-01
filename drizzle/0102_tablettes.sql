CREATE TABLE "clock_event_photos" (
	"event_id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"mime" text NOT NULL,
	"data" "bytea" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "clock_event_photos_size_ck" CHECK (octet_length("clock_event_photos"."data") <= 307200)
);
--> statement-breakpoint
CREATE TABLE "tablet_devices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"mode" text NOT NULL,
	"name" text NOT NULL,
	"photo_on_punch" boolean DEFAULT false NOT NULL,
	"pairing_code_hash" text,
	"pairing_expires_at" timestamp with time zone,
	"token_hash" text,
	"paired_at" timestamp with time zone,
	"last_seen_at" timestamp with time zone,
	"operator_employee_id" uuid,
	"operator_token_hash" text,
	"operator_until" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tablet_devices_mode_ck" CHECK ("tablet_devices"."mode" IN ('pointeuse', 'haccp'))
);
--> statement-breakpoint
ALTER TABLE "clock_event_photos" ADD CONSTRAINT "clock_event_photos_event_id_clock_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."clock_events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clock_event_photos" ADD CONSTRAINT "clock_event_photos_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tablet_devices" ADD CONSTRAINT "tablet_devices_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tablet_devices" ADD CONSTRAINT "tablet_devices_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tablet_devices" ADD CONSTRAINT "tablet_devices_operator_employee_id_employees_id_fk" FOREIGN KEY ("operator_employee_id") REFERENCES "public"."employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tablet_devices" ADD CONSTRAINT "tablet_devices_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "clock_event_photos_org_idx" ON "clock_event_photos" USING btree ("organization_id","created_at");--> statement-breakpoint
CREATE INDEX "tablet_devices_org_idx" ON "tablet_devices" USING btree ("organization_id","establishment_id");--> statement-breakpoint
CREATE UNIQUE INDEX "tablet_devices_token_uq" ON "tablet_devices" USING btree ("token_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "tablet_devices_pairing_uq" ON "tablet_devices" USING btree ("pairing_code_hash");