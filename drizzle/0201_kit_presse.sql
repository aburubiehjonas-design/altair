CREATE TABLE "press_kits" (
	"establishment_id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"public_token" text,
	"pitch" text DEFAULT '' NOT NULL,
	"photo_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "press_kits_pitch_ck" CHECK (char_length("press_kits"."pitch") <= 400)
);
--> statement-breakpoint
ALTER TABLE "press_kits" ADD CONSTRAINT "press_kits_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "press_kits" ADD CONSTRAINT "press_kits_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "press_kits" ADD CONSTRAINT "press_kits_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "press_kits_org_idx" ON "press_kits" USING btree ("organization_id");--> statement-breakpoint
CREATE UNIQUE INDEX "press_kits_public_token_uq" ON "press_kits" USING btree ("public_token");--> statement-breakpoint
SELECT altair_enable_tenant_rls();
