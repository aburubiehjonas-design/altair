CREATE TABLE "supplier_order_reminders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"day" date NOT NULL,
	"suppliers" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "reservation_settings" ADD COLUMN "self_cancel_enabled" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "reservation_settings" ADD COLUMN "self_cancel_minutes" integer DEFAULT 120 NOT NULL;--> statement-breakpoint
ALTER TABLE "reservations" ADD COLUMN "manage_token" text DEFAULT replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '') NOT NULL;--> statement-breakpoint
ALTER TABLE "set_menus" ADD COLUMN "courses" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "suppliers" ADD COLUMN "delivery_days" integer[] DEFAULT '{}'::integer[] NOT NULL;--> statement-breakpoint
ALTER TABLE "supplier_order_reminders" ADD CONSTRAINT "supplier_order_reminders_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_order_reminders" ADD CONSTRAINT "supplier_order_reminders_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "supplier_order_reminders_uq" ON "supplier_order_reminders" USING btree ("establishment_id","day");--> statement-breakpoint
CREATE UNIQUE INDEX "reservations_manage_token_uq" ON "reservations" USING btree ("manage_token");--> statement-breakpoint
ALTER TABLE "reservation_settings" ADD CONSTRAINT "reservation_settings_self_cancel_ck" CHECK ("reservation_settings"."self_cancel_minutes" BETWEEN 0 AND 10080);--> statement-breakpoint
ALTER TABLE "suppliers" ADD CONSTRAINT "suppliers_delivery_days_ck" CHECK ("suppliers"."delivery_days" <@ ARRAY[1,2,3,4,5,6,7]);
-- Isolation RLS (ADR-180) : nouvelles tables avec organization_id.
SELECT altair_enable_tenant_rls();
