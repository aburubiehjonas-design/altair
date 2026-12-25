CREATE TABLE "platform_costs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"label" text NOT NULL,
	"category" text NOT NULL,
	"amount" numeric(19, 4) NOT NULL,
	"period" text NOT NULL,
	"started_on" date NOT NULL,
	"ended_on" date,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "platform_costs_amount_ck" CHECK ("platform_costs"."amount" >= 0),
	CONSTRAINT "platform_costs_category_ck" CHECK ("platform_costs"."category" IN ('serveur', 'domaine', 'emails', 'applications', 'ia', 'autre')),
	CONSTRAINT "platform_costs_period_ck" CHECK ("platform_costs"."period" IN ('mois', 'an')),
	CONSTRAINT "platform_costs_dates_ck" CHECK ("platform_costs"."ended_on" IS NULL OR "platform_costs"."ended_on" >= "platform_costs"."started_on")
);
--> statement-breakpoint
CREATE TABLE "platform_incidents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"label" text NOT NULL,
	"status" text NOT NULL,
	"detail" text NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone,
	"notified_at" timestamp with time zone,
	CONSTRAINT "platform_incidents_status_ck" CHECK ("platform_incidents"."status" IN ('attention', 'panne'))
);
--> statement-breakpoint
ALTER TABLE "platform_costs" ADD CONSTRAINT "platform_costs_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "platform_costs_created_by_fkx" ON "platform_costs" USING btree ("created_by");--> statement-breakpoint
CREATE UNIQUE INDEX "platform_incidents_open_uq" ON "platform_incidents" USING btree ("code") WHERE "platform_incidents"."ended_at" IS NULL;--> statement-breakpoint
CREATE INDEX "platform_incidents_started_idx" ON "platform_incidents" USING btree ("started_at");