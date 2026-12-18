-- Lot 3 de l'audit Achats (v0.577) : notifications de livraison (une fois par commande) et inventaire express de la semaine.
CREATE TABLE "express_counts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"count_date" date NOT NULL,
	"lines" jsonb NOT NULL,
	"gap_value" numeric(19, 4),
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD COLUMN "delivery_due_alert_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD COLUMN "delivery_late_alert_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "express_counts" ADD CONSTRAINT "express_counts_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "express_counts" ADD CONSTRAINT "express_counts_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "express_counts" ADD CONSTRAINT "express_counts_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "express_counts_est_idx" ON "express_counts" USING btree ("establishment_id","count_date");--> statement-breakpoint
CREATE INDEX "express_counts_org_idx" ON "express_counts" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "express_counts_created_by_idx" ON "express_counts" USING btree ("created_by");--> statement-breakpoint
-- Isolation des restaurants (ADR-180) : la nouvelle table porte organization_id.
SELECT altair_enable_tenant_rls();
