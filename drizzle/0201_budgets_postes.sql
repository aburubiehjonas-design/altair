-- v0.401 : postes (cuisine, bar, salle, entretien) sur les commandes, budget de la semaine par poste et commandes à valider.
CREATE TABLE "purchase_budgets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"cost_center" text NOT NULL,
	"weekly_ht" numeric(19, 4) NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "purchase_budgets_center_ck" CHECK ("purchase_budgets"."cost_center" IN ('cuisine', 'bar', 'salle', 'entretien')),
	CONSTRAINT "purchase_budgets_amount_ck" CHECK ("purchase_budgets"."weekly_ht" > 0)
);
--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD COLUMN "cost_center" text;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD COLUMN "approval_requested_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD COLUMN "approval_requested_by" uuid;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD COLUMN "approved_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD COLUMN "approved_by" uuid;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD COLUMN "rejected_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD COLUMN "rejected_by" uuid;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD COLUMN "reject_reason" text;--> statement-breakpoint
ALTER TABLE "purchase_budgets" ADD CONSTRAINT "purchase_budgets_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_budgets" ADD CONSTRAINT "purchase_budgets_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_budgets" ADD CONSTRAINT "purchase_budgets_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "purchase_budgets_est_center_uq" ON "purchase_budgets" USING btree ("establishment_id","cost_center");--> statement-breakpoint
CREATE INDEX "purchase_budgets_org_idx" ON "purchase_budgets" USING btree ("organization_id");--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_approval_requested_by_users_id_fk" FOREIGN KEY ("approval_requested_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_rejected_by_users_id_fk" FOREIGN KEY ("rejected_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "purchase_orders_approval_idx" ON "purchase_orders" USING btree ("organization_id","establishment_id") WHERE "purchase_orders"."approval_requested_at" IS NOT NULL AND "purchase_orders"."status" = 'draft';--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_cost_center_ck" CHECK ("purchase_orders"."cost_center" IS NULL OR "purchase_orders"."cost_center" IN ('cuisine', 'bar', 'salle', 'entretien'));--> statement-breakpoint
SELECT altair_enable_tenant_rls();
