CREATE TABLE "menu_card_pages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"source_id" uuid NOT NULL,
	"page_no" integer NOT NULL,
	"png" "bytea" NOT NULL
);
--> statement-breakpoint
CREATE TABLE "menu_card_sources" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"file_name" text NOT NULL,
	"pdf" "bytea" NOT NULL,
	"size" integer NOT NULL,
	"sha256" text NOT NULL,
	"pages" jsonb NOT NULL,
	"items" jsonb NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "menu_cards" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"source_id" uuid NOT NULL,
	"title" text NOT NULL,
	"season" text,
	"edits" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_by" uuid NOT NULL,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "menu_cards_season_ck" CHECK ("menu_cards"."season" IS NULL OR "menu_cards"."season" IN ('hiver', 'printemps', 'ete', 'automne'))
);
--> statement-breakpoint
ALTER TABLE "menu_card_pages" ADD CONSTRAINT "menu_card_pages_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "menu_card_pages" ADD CONSTRAINT "menu_card_pages_source_id_menu_card_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."menu_card_sources"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "menu_card_sources" ADD CONSTRAINT "menu_card_sources_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "menu_card_sources" ADD CONSTRAINT "menu_card_sources_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "menu_card_sources" ADD CONSTRAINT "menu_card_sources_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "menu_cards" ADD CONSTRAINT "menu_cards_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "menu_cards" ADD CONSTRAINT "menu_cards_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "menu_cards" ADD CONSTRAINT "menu_cards_source_id_menu_card_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."menu_card_sources"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "menu_cards" ADD CONSTRAINT "menu_cards_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "menu_cards" ADD CONSTRAINT "menu_cards_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "menu_card_pages_source_page_uq" ON "menu_card_pages" USING btree ("source_id","page_no");--> statement-breakpoint
CREATE INDEX "menu_card_pages_org_idx" ON "menu_card_pages" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "menu_card_sources_est_idx" ON "menu_card_sources" USING btree ("establishment_id","created_at");--> statement-breakpoint
CREATE INDEX "menu_card_sources_org_idx" ON "menu_card_sources" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "menu_card_sources_created_by_idx" ON "menu_card_sources" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "menu_cards_est_idx" ON "menu_cards" USING btree ("establishment_id","updated_at");--> statement-breakpoint
CREATE INDEX "menu_cards_org_idx" ON "menu_cards" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "menu_cards_source_idx" ON "menu_cards" USING btree ("source_id");--> statement-breakpoint
CREATE INDEX "menu_cards_created_by_idx" ON "menu_cards" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "menu_cards_updated_by_idx" ON "menu_cards" USING btree ("updated_by");--> statement-breakpoint
SELECT altair_enable_tenant_rls();
