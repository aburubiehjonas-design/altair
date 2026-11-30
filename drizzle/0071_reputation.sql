CREATE TABLE "reputation_policies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid,
	"levels" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"tone" text,
	"language" text,
	"forbidden_words" jsonb,
	"email_alerts" boolean,
	"escalate_to" uuid,
	"updated_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reputation_policies_tone_ck" CHECK ("reputation_policies"."tone" IS NULL OR "reputation_policies"."tone" IN ('formel', 'chaleureux', 'sobre')),
	CONSTRAINT "reputation_policies_lang_ck" CHECK ("reputation_policies"."language" IS NULL OR "reputation_policies"."language" IN ('fr', 'en'))
);
--> statement-breakpoint
ALTER TABLE "reviews" ADD COLUMN "assigned_to" uuid;--> statement-breakpoint
ALTER TABLE "reviews" ADD COLUMN "assigned_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "reviews" ADD COLUMN "assigned_by" uuid;--> statement-breakpoint
ALTER TABLE "reviews" ADD COLUMN "rule_action" text;--> statement-breakpoint
ALTER TABLE "reviews" ADD COLUMN "alerted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "reputation_policies" ADD CONSTRAINT "reputation_policies_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reputation_policies" ADD CONSTRAINT "reputation_policies_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reputation_policies" ADD CONSTRAINT "reputation_policies_escalate_to_users_id_fk" FOREIGN KEY ("escalate_to") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reputation_policies" ADD CONSTRAINT "reputation_policies_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "reputation_policies_org_uq" ON "reputation_policies" USING btree ("organization_id") WHERE "reputation_policies"."establishment_id" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "reputation_policies_est_uq" ON "reputation_policies" USING btree ("establishment_id") WHERE "reputation_policies"."establishment_id" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_assigned_to_users_id_fk" FOREIGN KEY ("assigned_to") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_assigned_by_users_id_fk" FOREIGN KEY ("assigned_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "reviews_assigned_idx" ON "reviews" USING btree ("organization_id","assigned_to") WHERE "reviews"."assigned_to" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_rule_action_ck" CHECK ("reviews"."rule_action" IS NULL OR "reviews"."rule_action" IN ('remercier', 'remercier_inviter', 'demander_retour', 'transmettre', 'alerte'));