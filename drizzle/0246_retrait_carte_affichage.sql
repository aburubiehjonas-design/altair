SET LOCAL lock_timeout = '10s';
--> statement-breakpoint
CREATE TABLE "marketing_files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"file_name" text NOT NULL,
	"mime" text NOT NULL,
	"size" integer NOT NULL,
	"sha256" text NOT NULL,
	"data" "bytea" NOT NULL,
	"file_date" date,
	"created_by" uuid,
	"updated_by" uuid,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "marketing_files_kind_ck" CHECK ("marketing_files"."kind" IN ('menu', 'affiche', 'evenement', 'autre')),
	CONSTRAINT "marketing_files_mime_ck" CHECK ("marketing_files"."mime" IN ('application/pdf', 'image/jpeg', 'image/png', 'image/webp'))
);
--> statement-breakpoint
ALTER TABLE "marketing_files" ADD CONSTRAINT "marketing_files_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marketing_files" ADD CONSTRAINT "marketing_files_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marketing_files" ADD CONSTRAINT "marketing_files_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marketing_files" ADD CONSTRAINT "marketing_files_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "marketing_files_est_idx" ON "marketing_files" USING btree ("establishment_id","created_at");--> statement-breakpoint
CREATE INDEX "marketing_files_org_idx" ON "marketing_files" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "marketing_files_created_by_idx" ON "marketing_files" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "marketing_files_updated_by_idx" ON "marketing_files" USING btree ("updated_by");--> statement-breakpoint
-- Ma carte, Affichage et le Calendrier marketing retirés (v0.505, demande du porteur du 16/12/2026, choix « Supprimer les
-- tables »). Avant de supprimer, les cartes PDF déposées dans Ma carte (PDF d'origine) et les derniers PDF récupérés de Canva
-- sont recopiés dans « Mes fichiers » pour être réimprimés. Les affiches dessinées dans ALTAIR n'existaient pas en fichier :
-- elles ne sont pas recopiées.
INSERT INTO "marketing_files" ("organization_id", "establishment_id", "kind", "title", "file_name", "mime", "size", "sha256", "data", "created_by", "created_at", "updated_at")
SELECT s."organization_id", s."establishment_id", 'menu',
  left(COALESCE(NULLIF(btrim((SELECT c."title" FROM "menu_cards" c WHERE c."source_id" = s."id" AND c."archived_at" IS NULL ORDER BY c."updated_at" DESC LIMIT 1)), ''),
    NULLIF(btrim(regexp_replace(s."file_name", '\.pdf$', '', 'i')), ''), 'Carte'), 120),
  left(s."file_name", 160), 'application/pdf', length(s."pdf"), encode(sha256(s."pdf"), 'hex'), s."pdf", s."created_by", s."created_at", now()
FROM "menu_card_sources" s
WHERE length(s."pdf") > 0;--> statement-breakpoint
INSERT INTO "marketing_files" ("organization_id", "establishment_id", "kind", "title", "file_name", "mime", "size", "sha256", "data", "created_by", "created_at", "updated_at")
SELECT d."organization_id", d."establishment_id", CASE WHEN d."kind" = 'carte' THEN 'menu' ELSE 'affiche' END,
  left(COALESCE(NULLIF(btrim(d."title"), ''), 'Canva'), 120), left(COALESCE(NULLIF(btrim(d."title"), ''), 'canva'), 150) || '.pdf',
  'application/pdf', length(d."last_pdf"), encode(sha256(d."last_pdf"), 'hex'), d."last_pdf", d."created_by", COALESCE(d."last_import_at", d."created_at"), now()
FROM "canva_designs" d
WHERE d."last_pdf" IS NOT NULL AND length(d."last_pdf") > 0;--> statement-breakpoint
ALTER TABLE "canva_designs" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "marketing_calendar_settings" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "marketing_events" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "marketing_posters" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "menu_card_pages" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "menu_card_sources" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "menu_cards" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "poster_backgrounds" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP TABLE "canva_designs" CASCADE;--> statement-breakpoint
DROP TABLE "marketing_calendar_settings" CASCADE;--> statement-breakpoint
DROP TABLE "marketing_events" CASCADE;--> statement-breakpoint
DROP TABLE "marketing_posters" CASCADE;--> statement-breakpoint
DROP TABLE "menu_card_pages" CASCADE;--> statement-breakpoint
DROP TABLE "menu_card_sources" CASCADE;--> statement-breakpoint
DROP TABLE "menu_cards" CASCADE;--> statement-breakpoint
DROP TABLE "poster_backgrounds" CASCADE;--> statement-breakpoint
DROP INDEX "establishments_menu_token_uq";--> statement-breakpoint
ALTER TABLE "establishments" DROP COLUMN "menu_token";--> statement-breakpoint
ALTER TABLE "establishments" DROP COLUMN "menu_google";;--> statement-breakpoint
-- Isolation des restaurants (ADR-180) : les nouvelles tables portent organization_id.
SELECT altair_enable_tenant_rls();
