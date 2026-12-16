CREATE TABLE "group_booking_changes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"group_booking_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"changes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"note" text,
	"origin" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "group_booking_changes_kind_ck" CHECK ("group_booking_changes"."kind" IN ('creation', 'modification', 'annulation', 'reprise')),
	CONSTRAINT "group_booking_changes_origin_ck" CHECK ("group_booking_changes"."origin" IN ('compte', 'pdf'))
);
--> statement-breakpoint
CREATE TABLE "group_bookings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"source" text DEFAULT 'club_groupes' NOT NULL,
	"external_ref" text NOT NULL,
	"day" date NOT NULL,
	"time" text NOT NULL,
	"service" text NOT NULL,
	"state" text NOT NULL,
	"to_validate" boolean DEFAULT false NOT NULL,
	"pax" integer NOT NULL,
	"free_pax" integer DEFAULT 0 NOT NULL,
	"child_pax" integer DEFAULT 0 NOT NULL,
	"child_free_pax" integer DEFAULT 0 NOT NULL,
	"agency" text DEFAULT '' NOT NULL,
	"group_name" text DEFAULT '' NOT NULL,
	"nationality" text,
	"menu_title" text,
	"menu" text,
	"price_per_pax" numeric(19, 4),
	"child_price" numeric(19, 4),
	"vat10_per_pax" numeric(19, 4),
	"vat20_per_pax" numeric(19, 4),
	"divers10" numeric(19, 4),
	"divers20" numeric(19, 4),
	"total_ttc" numeric(19, 4),
	"arrivals" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"info" text,
	"billing" text,
	"source_updated_on" date,
	"change_note" text,
	"pdf" "bytea",
	"pdf_name" text,
	"origin" text NOT NULL,
	"unseen" boolean DEFAULT true NOT NULL,
	"cancelled_at" timestamp with time zone,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "group_bookings_state_ck" CHECK ("group_bookings"."state" IN ('option', 'confirmee', 'annulee')),
	CONSTRAINT "group_bookings_service_ck" CHECK ("group_bookings"."service" IN ('dejeuner', 'diner', 'autre')),
	CONSTRAINT "group_bookings_origin_ck" CHECK ("group_bookings"."origin" IN ('compte', 'pdf')),
	CONSTRAINT "group_bookings_pax_ck" CHECK ("group_bookings"."pax" BETWEEN 0 AND 2000 AND "group_bookings"."free_pax" BETWEEN 0 AND 2000 AND "group_bookings"."child_pax" BETWEEN 0 AND 2000 AND "group_bookings"."child_free_pax" BETWEEN 0 AND 2000),
	CONSTRAINT "group_bookings_time_ck" CHECK ("group_bookings"."time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')
);
--> statement-breakpoint
ALTER TABLE "group_booking_changes" ADD CONSTRAINT "group_booking_changes_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_booking_changes" ADD CONSTRAINT "group_booking_changes_group_booking_id_group_bookings_id_fk" FOREIGN KEY ("group_booking_id") REFERENCES "public"."group_bookings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_bookings" ADD CONSTRAINT "group_bookings_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_bookings" ADD CONSTRAINT "group_bookings_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "group_booking_changes_idx" ON "group_booking_changes" USING btree ("group_booking_id","created_at");--> statement-breakpoint
CREATE INDEX "group_booking_changes_org_idx" ON "group_booking_changes" USING btree ("organization_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "group_bookings_ref_uq" ON "group_bookings" USING btree ("establishment_id","source","external_ref");--> statement-breakpoint
CREATE INDEX "group_bookings_day_idx" ON "group_bookings" USING btree ("organization_id","establishment_id","day");--> statement-breakpoint
-- Isolation des restaurants (ADR-180) : les nouvelles tables portent organization_id.
SELECT altair_enable_tenant_rls();
