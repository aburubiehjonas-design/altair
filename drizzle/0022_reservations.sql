CREATE EXTENSION IF NOT EXISTS btree_gist;--> statement-breakpoint
CREATE TABLE "customers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"first_name" text,
	"last_name" text NOT NULL,
	"phone" text,
	"email" text,
	"notes" text,
	"allergies" text,
	"vip" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "reservation_exceptions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"day" date NOT NULL,
	"service_id" uuid,
	"closed" boolean DEFAULT true NOT NULL,
	"service_capacity" integer,
	"note" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reservation_exceptions_cap_ck" CHECK ("reservation_exceptions"."closed" OR "reservation_exceptions"."service_capacity" > 0)
);
--> statement-breakpoint
CREATE TABLE "reservation_services" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"name" text NOT NULL,
	"weekdays" jsonb NOT NULL,
	"first_time" text NOT NULL,
	"last_time" text NOT NULL,
	"slot_minutes" integer DEFAULT 30 NOT NULL,
	"slot_capacity" integer,
	"service_capacity" integer,
	"duration_minutes" integer DEFAULT 120 NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reservation_services_time_ck" CHECK ("reservation_services"."first_time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND "reservation_services"."last_time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
	CONSTRAINT "reservation_services_slot_ck" CHECK ("reservation_services"."slot_minutes" IN (15, 30, 60) AND "reservation_services"."duration_minutes" BETWEEN 15 AND 720),
	CONSTRAINT "reservation_services_cap_ck" CHECK (("reservation_services"."slot_capacity" IS NULL OR "reservation_services"."slot_capacity" > 0) AND ("reservation_services"."service_capacity" IS NULL OR "reservation_services"."service_capacity" > 0))
);
--> statement-breakpoint
CREATE TABLE "reservation_tables" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"reservation_id" uuid NOT NULL,
	"table_id" uuid NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"released_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reservation_tables_range_ck" CHECK ("reservation_tables"."ends_at" > "reservation_tables"."starts_at")
);
--> statement-breakpoint
CREATE TABLE "reservations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"service_id" uuid,
	"customer_id" uuid,
	"day" date NOT NULL,
	"time" text NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"covers" integer NOT NULL,
	"status" text DEFAULT 'confirmee' NOT NULL,
	"source" text DEFAULT 'telephone' NOT NULL,
	"name" text NOT NULL,
	"phone" text,
	"email" text,
	"request" text,
	"internal_note" text,
	"arrived_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"cancel_reason" text,
	"confirmation_sent_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reservations_status_ck" CHECK ("reservations"."status" IN ('en_attente', 'confirmee', 'arrivee', 'terminee', 'no_show', 'annulee')),
	CONSTRAINT "reservations_covers_ck" CHECK ("reservations"."covers" BETWEEN 1 AND 500),
	CONSTRAINT "reservations_time_ck" CHECK ("reservations"."time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND "reservations"."ends_at" > "reservations"."starts_at")
);
--> statement-breakpoint
ALTER TABLE "customers" ADD CONSTRAINT "customers_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reservation_exceptions" ADD CONSTRAINT "reservation_exceptions_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reservation_exceptions" ADD CONSTRAINT "reservation_exceptions_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reservation_exceptions" ADD CONSTRAINT "reservation_exceptions_service_id_reservation_services_id_fk" FOREIGN KEY ("service_id") REFERENCES "public"."reservation_services"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reservation_exceptions" ADD CONSTRAINT "reservation_exceptions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reservation_services" ADD CONSTRAINT "reservation_services_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reservation_services" ADD CONSTRAINT "reservation_services_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reservation_tables" ADD CONSTRAINT "reservation_tables_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reservation_tables" ADD CONSTRAINT "reservation_tables_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reservation_tables" ADD CONSTRAINT "reservation_tables_reservation_id_reservations_id_fk" FOREIGN KEY ("reservation_id") REFERENCES "public"."reservations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reservation_tables" ADD CONSTRAINT "reservation_tables_table_id_floor_items_id_fk" FOREIGN KEY ("table_id") REFERENCES "public"."floor_items"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reservations" ADD CONSTRAINT "reservations_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reservations" ADD CONSTRAINT "reservations_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reservations" ADD CONSTRAINT "reservations_service_id_reservation_services_id_fk" FOREIGN KEY ("service_id") REFERENCES "public"."reservation_services"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reservations" ADD CONSTRAINT "reservations_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reservations" ADD CONSTRAINT "reservations_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "customers_org_idx" ON "customers" USING btree ("organization_id","last_name");--> statement-breakpoint
CREATE INDEX "customers_phone_idx" ON "customers" USING btree ("organization_id","phone");--> statement-breakpoint
CREATE INDEX "customers_email_idx" ON "customers" USING btree ("organization_id","email");--> statement-breakpoint
CREATE INDEX "reservation_exceptions_day_idx" ON "reservation_exceptions" USING btree ("establishment_id","day");--> statement-breakpoint
CREATE INDEX "reservation_services_est_idx" ON "reservation_services" USING btree ("organization_id","establishment_id");--> statement-breakpoint
CREATE INDEX "reservation_tables_res_idx" ON "reservation_tables" USING btree ("reservation_id");--> statement-breakpoint
CREATE INDEX "reservation_tables_table_idx" ON "reservation_tables" USING btree ("table_id","starts_at");--> statement-breakpoint
CREATE INDEX "reservations_day_idx" ON "reservations" USING btree ("organization_id","establishment_id","day");--> statement-breakpoint
CREATE INDEX "reservations_customer_idx" ON "reservations" USING btree ("customer_id");--> statement-breakpoint
-- Anti double réservation : une table n'est jamais attribuée deux fois sur des créneaux qui se chevauchent.
ALTER TABLE "reservation_tables" ADD CONSTRAINT "reservation_tables_no_overlap" EXCLUDE USING gist ("table_id" WITH =, tstzrange("starts_at", "ends_at", '[)') WITH &&) WHERE ("released_at" IS NULL);
