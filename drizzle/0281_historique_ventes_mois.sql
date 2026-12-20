-- v0.657.0 : historique mensuel des ventes lu dans les exports Excel « Synthèse » de Cashpad (jamais mêlé aux tickets).
CREATE TABLE "sales_month_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"month" date NOT NULL,
	"kind" text NOT NULL,
	"category" text DEFAULT '' NOT NULL,
	"label" text DEFAULT '' NOT NULL,
	"quantity" numeric(19, 4),
	"amount_ht" numeric(19, 4),
	"vat" numeric(19, 4),
	"amount_ttc" numeric(19, 4),
	"tickets" integer,
	"covers" integer,
	"source" text DEFAULT 'cashpad_synthese' NOT NULL,
	"file_name" text NOT NULL,
	"imported_by" uuid,
	"imported_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sales_month_history_month_ck" CHECK (extract(day from "sales_month_history"."month") = 1),
	CONSTRAINT "sales_month_history_kind_ck" CHECK ("sales_month_history"."kind" IN ('total', 'vat', 'category', 'product', 'payment'))
);
--> statement-breakpoint
ALTER TABLE "sales_month_history" ADD CONSTRAINT "sales_month_history_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_month_history" ADD CONSTRAINT "sales_month_history_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_month_history" ADD CONSTRAINT "sales_month_history_imported_by_users_id_fk" FOREIGN KEY ("imported_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "sales_month_history_uq" ON "sales_month_history" USING btree ("establishment_id","month","kind","category","label");--> statement-breakpoint
CREATE INDEX "sales_month_history_org_idx" ON "sales_month_history" USING btree ("organization_id","month");--> statement-breakpoint
CREATE INDEX "sales_month_history_imported_by_idx" ON "sales_month_history" USING btree ("imported_by");--> statement-breakpoint
SELECT altair_enable_tenant_rls();
