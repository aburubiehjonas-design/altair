CREATE TABLE "purchasing_weekly_digests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"week_from" date NOT NULL,
	"recipients" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "purchasing_weekly_digests_recipients_ck" CHECK ("purchasing_weekly_digests"."recipients" >= 0)
);
--> statement-breakpoint
ALTER TABLE "purchasing_weekly_digests" ADD CONSTRAINT "purchasing_weekly_digests_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "purchasing_weekly_digests_uq" ON "purchasing_weekly_digests" USING btree ("organization_id","week_from");
--> statement-breakpoint
SELECT altair_enable_tenant_rls();
