CREATE TABLE "ai_reco_dismissals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"reco_id" text NOT NULL,
	"title" text NOT NULL,
	"reason" text NOT NULL,
	"until" date NOT NULL,
	"dismissed_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_reco_dismissals_reason_ck" CHECK (length(trim("ai_reco_dismissals"."reason")) >= 3)
);
--> statement-breakpoint
ALTER TABLE "ai_reco_dismissals" ADD CONSTRAINT "ai_reco_dismissals_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_reco_dismissals" ADD CONSTRAINT "ai_reco_dismissals_dismissed_by_users_id_fk" FOREIGN KEY ("dismissed_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "ai_reco_dismissals_uq" ON "ai_reco_dismissals" USING btree ("organization_id","reco_id");