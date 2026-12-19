CREATE TABLE "ad_budgets" (
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"platform" text NOT NULL,
	"monthly_budget" numeric(19, 2) NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ad_budgets_establishment_id_platform_pk" PRIMARY KEY("establishment_id","platform"),
	CONSTRAINT "ad_budgets_platform_ck" CHECK ("ad_budgets"."platform" IN ('meta', 'google')),
	CONSTRAINT "ad_budgets_amount_ck" CHECK ("ad_budgets"."monthly_budget" > 0)
);
--> statement-breakpoint
CREATE TABLE "ad_spend_days" (
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"platform" text NOT NULL,
	"day" date NOT NULL,
	"spend" numeric(12, 2) NOT NULL,
	"currency" text NOT NULL,
	"impressions" integer DEFAULT 0 NOT NULL,
	"clicks" integer DEFAULT 0 NOT NULL,
	"reach" integer,
	"read_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ad_spend_days_establishment_id_platform_day_pk" PRIMARY KEY("establishment_id","platform","day"),
	CONSTRAINT "ad_spend_days_platform_ck" CHECK ("ad_spend_days"."platform" IN ('meta', 'google')),
	CONSTRAINT "ad_spend_days_spend_ck" CHECK ("ad_spend_days"."spend" >= 0)
);
--> statement-breakpoint
ALTER TABLE "ad_budgets" ADD CONSTRAINT "ad_budgets_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ad_budgets" ADD CONSTRAINT "ad_budgets_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ad_budgets" ADD CONSTRAINT "ad_budgets_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ad_spend_days" ADD CONSTRAINT "ad_spend_days_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ad_spend_days" ADD CONSTRAINT "ad_spend_days_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ad_budgets_org_idx" ON "ad_budgets" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "ad_budgets_updated_by_idx" ON "ad_budgets" USING btree ("updated_by");--> statement-breakpoint
CREATE INDEX "ad_spend_days_org_idx" ON "ad_spend_days" USING btree ("organization_id","day");--> statement-breakpoint
SELECT altair_enable_tenant_rls();