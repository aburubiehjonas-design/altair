CREATE TABLE "canva_designs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"menu_card_id" uuid,
	"poster_id" uuid,
	"canva_design_id" text NOT NULL,
	"correlation" text NOT NULL,
	"title" text NOT NULL,
	"width" integer,
	"height" integer,
	"last_pdf" "bytea",
	"last_png" "bytea",
	"last_import_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "canva_designs_kind_ck" CHECK ("canva_designs"."kind" IN ('carte', 'affiche'))
);
--> statement-breakpoint
ALTER TABLE "canva_designs" ADD CONSTRAINT "canva_designs_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "canva_designs" ADD CONSTRAINT "canva_designs_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "canva_designs" ADD CONSTRAINT "canva_designs_menu_card_id_menu_cards_id_fk" FOREIGN KEY ("menu_card_id") REFERENCES "public"."menu_cards"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "canva_designs" ADD CONSTRAINT "canva_designs_poster_id_marketing_posters_id_fk" FOREIGN KEY ("poster_id") REFERENCES "public"."marketing_posters"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "canva_designs" ADD CONSTRAINT "canva_designs_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "canva_designs_correlation_uq" ON "canva_designs" USING btree ("correlation");--> statement-breakpoint
CREATE INDEX "canva_designs_est_idx" ON "canva_designs" USING btree ("establishment_id","updated_at");--> statement-breakpoint
CREATE INDEX "canva_designs_org_idx" ON "canva_designs" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "canva_designs_card_idx" ON "canva_designs" USING btree ("menu_card_id");--> statement-breakpoint
CREATE INDEX "canva_designs_poster_idx" ON "canva_designs" USING btree ("poster_id");--> statement-breakpoint
CREATE INDEX "canva_designs_created_by_idx" ON "canva_designs" USING btree ("created_by");--> statement-breakpoint
SELECT altair_enable_tenant_rls();

