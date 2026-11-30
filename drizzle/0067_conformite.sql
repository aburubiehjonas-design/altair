CREATE TABLE "compliance_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"obligation_id" uuid NOT NULL,
	"status" text NOT NULL,
	"document_id" uuid,
	"note" text,
	"reason" text,
	"verified_by" uuid,
	"verified_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "compliance_items_status_ck" CHECK ("compliance_items"."status" IN ('verifie', 'non_applicable_declare')),
	CONSTRAINT "compliance_items_proof_ck" CHECK (("compliance_items"."status" <> 'verifie' OR "compliance_items"."document_id" IS NOT NULL) AND ("compliance_items"."status" <> 'non_applicable_declare' OR "compliance_items"."reason" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "establishment_regulatory_profiles" (
	"establishment_id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"on_site" boolean,
	"takeaway" boolean,
	"delivery" boolean,
	"seating_capacity" integer,
	"erp_category" text,
	"erp_type" text,
	"headcount_declared" integer,
	"alcohol_licence" text,
	"terrace" boolean,
	"music" boolean,
	"cameras" boolean,
	"fryer" boolean,
	"minors_employed" boolean,
	"foreign_workers" boolean,
	"franchise" boolean,
	"notes" text,
	"updated_by" uuid,
	"updated_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "establishment_regulatory_profiles_erp_ck" CHECK ("establishment_regulatory_profiles"."erp_category" IS NULL OR "establishment_regulatory_profiles"."erp_category" IN ('1', '2', '3', '4', '5')),
	CONSTRAINT "establishment_regulatory_profiles_licence_ck" CHECK ("establishment_regulatory_profiles"."alcohol_licence" IS NULL OR "establishment_regulatory_profiles"."alcohol_licence" IN ('aucune', 'petite_licence_restaurant', 'licence_restaurant', 'licence_3', 'licence_4', 'petite_licence_emporter', 'licence_emporter', 'inconnue')),
	CONSTRAINT "establishment_regulatory_profiles_counts_ck" CHECK (("establishment_regulatory_profiles"."seating_capacity" IS NULL OR "establishment_regulatory_profiles"."seating_capacity" >= 0) AND ("establishment_regulatory_profiles"."headcount_declared" IS NULL OR "establishment_regulatory_profiles"."headcount_declared" >= 0))
);
--> statement-breakpoint
CREATE TABLE "regulatory_obligations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"title" text NOT NULL,
	"domain" text NOT NULL,
	"description" text,
	"applicability" jsonb,
	"source_status" text NOT NULL,
	"source_reference" text,
	"source_url" text,
	"reference_origin" text NOT NULL,
	"catalogued_on" date NOT NULL,
	"verified_at" date,
	"validation_status" text DEFAULT 'non_validee' NOT NULL,
	"validator_name" text,
	"validator_quality" text,
	"validated_on" date,
	"legal_delay_text" text,
	"hr_check" text,
	"active" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "regulatory_obligations_domain_ck" CHECK ("regulatory_obligations"."domain" IN ('hygiene', 'social', 'securite', 'fiscal', 'affichage', 'licences', 'consommateurs', 'environnement', 'donnees_personnelles')),
	CONSTRAINT "regulatory_obligations_source_ck" CHECK ("regulatory_obligations"."source_status" IN ('documentee', 'a_documenter') AND ("regulatory_obligations"."source_status" = 'a_documenter' OR "regulatory_obligations"."source_reference" IS NOT NULL)),
	CONSTRAINT "regulatory_obligations_validation_ck" CHECK ("regulatory_obligations"."validation_status" IN ('non_validee', 'validee_par_professionnel') AND ("regulatory_obligations"."validation_status" = 'non_validee' OR ("regulatory_obligations"."validator_name" IS NOT NULL AND "regulatory_obligations"."validator_quality" IS NOT NULL AND "regulatory_obligations"."validated_on" IS NOT NULL))),
	CONSTRAINT "regulatory_obligations_active_ck" CHECK (NOT "regulatory_obligations"."active" OR ("regulatory_obligations"."validation_status" = 'validee_par_professionnel' AND "regulatory_obligations"."source_status" = 'documentee' AND "regulatory_obligations"."source_url" IS NOT NULL AND "regulatory_obligations"."verified_at" IS NOT NULL)),
	CONSTRAINT "regulatory_obligations_hr_ck" CHECK ("regulatory_obligations"."hr_check" IS NULL OR "regulatory_obligations"."hr_check" IN ('work_permit', 'medical_visit', 'dpae'))
);
--> statement-breakpoint
ALTER TABLE "employee_contracts" ADD COLUMN "dpae_status" text;--> statement-breakpoint
ALTER TABLE "employee_contracts" ADD COLUMN "dpae_declared_on" date;--> statement-breakpoint
ALTER TABLE "employee_contracts" ADD COLUMN "dpae_reference" text;--> statement-breakpoint
ALTER TABLE "employee_contracts" ADD COLUMN "dpae_note" text;--> statement-breakpoint
ALTER TABLE "employees" ADD COLUMN "medical_visit_next_due" date;--> statement-breakpoint
ALTER TABLE "compliance_items" ADD CONSTRAINT "compliance_items_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "compliance_items" ADD CONSTRAINT "compliance_items_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "compliance_items" ADD CONSTRAINT "compliance_items_obligation_id_regulatory_obligations_id_fk" FOREIGN KEY ("obligation_id") REFERENCES "public"."regulatory_obligations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "compliance_items" ADD CONSTRAINT "compliance_items_document_id_business_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."business_documents"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "compliance_items" ADD CONSTRAINT "compliance_items_verified_by_users_id_fk" FOREIGN KEY ("verified_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "establishment_regulatory_profiles" ADD CONSTRAINT "establishment_regulatory_profiles_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "establishment_regulatory_profiles" ADD CONSTRAINT "establishment_regulatory_profiles_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "establishment_regulatory_profiles" ADD CONSTRAINT "establishment_regulatory_profiles_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "compliance_items_uq" ON "compliance_items" USING btree ("organization_id","establishment_id","obligation_id");--> statement-breakpoint
CREATE INDEX "compliance_items_document_idx" ON "compliance_items" USING btree ("document_id");--> statement-breakpoint
CREATE INDEX "establishment_regulatory_profiles_org_idx" ON "establishment_regulatory_profiles" USING btree ("organization_id");--> statement-breakpoint
CREATE UNIQUE INDEX "regulatory_obligations_code_uq" ON "regulatory_obligations" USING btree ("code");--> statement-breakpoint
ALTER TABLE "employee_contracts" ADD CONSTRAINT "employee_contracts_dpae_ck" CHECK (("employee_contracts"."dpae_status" IS NULL OR "employee_contracts"."dpae_status" IN ('enregistree', 'non_concernee_declaree')) AND ("employee_contracts"."dpae_status" IS DISTINCT FROM 'enregistree' OR "employee_contracts"."dpae_declared_on" IS NOT NULL) AND ("employee_contracts"."dpae_status" IS DISTINCT FROM 'non_concernee_declaree' OR "employee_contracts"."dpae_note" IS NOT NULL));
--> statement-breakpoint
-- Catalogue initial (ADR-092, COMPLIANCE_REGISTER.md) : aucune ligne validée ni active, aucune URL ni date de vérification ;
-- références reprises du dépôt ou « source à documenter ». Aucun délai, seuil ni sanction.
INSERT INTO "regulatory_obligations" ("code", "title", "domain", "description", "applicability", "source_status", "source_reference", "source_url", "reference_origin", "catalogued_on", "verified_at", "validation_status", "hr_check", "active") VALUES
('HYG-TEMP-CONSERVATION', 'Températures de conservation des denrées', 'hygiene', 'Référence citée dans ALTAIR : Arrêté du 21 décembre 2009. Contenu, conditions et éventuels délais à valider par un professionnel.', NULL, 'documentee', 'Arrêté du 21 décembre 2009', NULL, 'src/lib/haccp/rules.ts l.4 ; src/app/(app)/haccp/equipements/page.tsx l.67', '2026-11-29', NULL, 'non_validee', NULL, false),
('HYG-TEMP-PRODUITS', 'Refroidissement rapide et remise en température', 'hygiene', 'Référence citée dans ALTAIR : Arrêté du 21 décembre 2009, annexe IV. Contenu, conditions et éventuels délais à valider par un professionnel.', NULL, 'documentee', 'Arrêté du 21 décembre 2009, annexe IV', NULL, 'src/lib/haccp/rules.ts l.175 ; src/app/(app)/haccp/temperatures-produit/page.tsx l.37', '2026-11-29', NULL, 'non_validee', NULL, false),
('HYG-TRACABILITE', 'Traçabilité des denrées', 'hygiene', 'Référence citée dans ALTAIR : Règlement (CE) n° 178/2002, art. 18. Contenu, conditions et éventuels délais à valider par un professionnel.', NULL, 'documentee', 'Règlement (CE) n° 178/2002, art. 18', NULL, 'src/app/(app)/haccp/tracabilite/page.tsx l.33', '2026-11-29', NULL, 'non_validee', NULL, false),
('HYG-HUILES-FRITURE', 'Contrôle des huiles de friture', 'hygiene', 'Référence citée dans ALTAIR : Décret n° 2008-184. Contenu, conditions et éventuels délais à valider par un professionnel.', '{"requires": ["fryer"]}'::jsonb, 'documentee', 'Décret n° 2008-184', NULL, 'src/lib/haccp/rules.ts l.115 ; src/app/(app)/haccp/huiles/page.tsx l.28', '2026-11-29', NULL, 'non_validee', NULL, false),
('CONSO-ALLERGENES', 'Information sur les allergènes', 'consommateurs', 'Référence citée dans ALTAIR : Règlement (UE) n° 1169/2011, annexe II (liste des 14 allergènes). Contenu, conditions et éventuels délais à valider par un professionnel.', NULL, 'documentee', 'Règlement (UE) n° 1169/2011, annexe II (liste des 14 allergènes)', NULL, 'src/lib/recipes/allergens.ts l.2', '2026-11-29', NULL, 'non_validee', NULL, false),
('SOC-CERTIFICAT-TRAVAIL', 'Certificat de travail remis à la fin du contrat', 'social', 'Référence citée dans ALTAIR : Code du travail, art. L. 1234-19 et D. 1234-6. Contenu, conditions et éventuels délais à valider par un professionnel.', '{"requires": ["employees"]}'::jsonb, 'documentee', 'Code du travail, art. L. 1234-19 et D. 1234-6', NULL, 'src/lib/team/documents.ts l.193', '2026-11-29', NULL, 'non_validee', NULL, false),
('SOC-DUREE-MAX-HCR', 'Durée maximale hebdomadaire (convention HCR)', 'social', 'Référence citée dans ALTAIR : Convention HCR (IDCC 1979), avenant n° 2 du 5 février 2007, art. 21. Contenu, conditions et éventuels délais à valider par un professionnel.', '{"idcc": ["1979"], "requires": ["employees"]}'::jsonb, 'documentee', 'Convention HCR (IDCC 1979), avenant n° 2 du 5 février 2007, art. 21', NULL, 'src/lib/team/planning.ts l.4', '2026-11-29', NULL, 'non_validee', NULL, false),
('SOC-REGISTRE-PERSONNEL', 'Registre unique du personnel', 'social', 'Référence citée dans ALTAIR : Code du travail, art. L. 1221-13 et D. 1221-23. Contenu, conditions et éventuels délais à valider par un professionnel.', '{"requires": ["employees"]}'::jsonb, 'documentee', 'Code du travail, art. L. 1221-13 et D. 1221-23', NULL, 'src/lib/services/team.ts, commentaire de personnelRegister() ; src/app/(app)/equipe/registre/route.ts, commentaire de GET() ; ALTAIR_MASTER_PLAN.md §15.3 l.718', '2026-11-29', NULL, 'non_validee', NULL, false),
('SOC-DPAE', 'Déclaration préalable à l''embauche (DPAE)', 'social', 'Intitulé repris du cahier des charges ALTAIR. Source officielle, contenu et conditions à documenter, puis à valider par un professionnel.', '{"requires": ["employees"]}'::jsonb, 'a_documenter', NULL, NULL, 'ALTAIR_MASTER_PLAN.md §15.3 l.719 et l.753', '2026-11-29', NULL, 'non_validee', 'dpae', false),
('SOC-AUTORISATION-TRAVAIL', 'Autorisation de travail des salariés concernés', 'social', 'Intitulé repris du cahier des charges ALTAIR. Source officielle, contenu et conditions à documenter, puis à valider par un professionnel.', '{"requires": ["foreign_workers"]}'::jsonb, 'a_documenter', NULL, NULL, 'ALTAIR_MASTER_PLAN.md §15.3 l.740 et l.754', '2026-11-29', NULL, 'non_validee', 'work_permit', false),
('SOC-VISITE-INFO-PREVENTION', 'Suivi médical (visite d''information et de prévention)', 'social', 'Intitulé repris du cahier des charges ALTAIR. Source officielle, contenu et conditions à documenter, puis à valider par un professionnel.', '{"requires": ["employees"]}'::jsonb, 'a_documenter', NULL, NULL, 'ALTAIR_MASTER_PLAN.md §15.4 l.774 ; src/lib/db/schema.ts (employees.medical_visit_date)', '2026-11-29', NULL, 'non_validee', 'medical_visit', false),
('SOC-DUERP', 'Document unique d''évaluation des risques (DUERP)', 'social', 'Intitulé repris du cahier des charges ALTAIR. Source officielle, contenu et conditions à documenter, puis à valider par un professionnel.', '{"requires": ["employees"]}'::jsonb, 'a_documenter', NULL, NULL, 'ALTAIR_MASTER_PLAN.md §15.4 l.771', '2026-11-29', NULL, 'non_validee', NULL, false),
('SOC-MINEURS', 'Emploi de salariés mineurs', 'social', 'Intitulé repris du cahier des charges ALTAIR. Source officielle, contenu et conditions à documenter, puis à valider par un professionnel.', '{"requires": ["minors"]}'::jsonb, 'a_documenter', NULL, NULL, 'ALTAIR_MASTER_PLAN.md §15.4 l.770', '2026-11-29', NULL, 'non_validee', NULL, false),
('HYG-PMS', 'Plan de maîtrise sanitaire', 'hygiene', 'Intitulé repris du cahier des charges ALTAIR. Source officielle, contenu et conditions à documenter, puis à valider par un professionnel.', NULL, 'a_documenter', NULL, NULL, 'ALTAIR_MASTER_PLAN.md §15.6 l.862', '2026-11-29', NULL, 'non_validee', NULL, false),
('HYG-FORMATION', 'Formation en hygiène alimentaire', 'hygiene', 'Intitulé repris du cahier des charges ALTAIR. Source officielle, contenu et conditions à documenter, puis à valider par un professionnel.', NULL, 'a_documenter', NULL, NULL, 'ALTAIR_MASTER_PLAN.md §15.6 l.866', '2026-11-29', NULL, 'non_validee', NULL, false),
('HYG-DECLARATION-DENREES-ANIMALES', 'Déclaration de manipulation de denrées animales', 'hygiene', 'Intitulé repris du cahier des charges ALTAIR. Source officielle, contenu et conditions à documenter, puis à valider par un professionnel.', NULL, 'a_documenter', NULL, NULL, 'ALTAIR_MASTER_PLAN.md §15.6 l.864', '2026-11-29', NULL, 'non_validee', NULL, false),
('CONSO-ORIGINE-VIANDES', 'Origine des viandes', 'consommateurs', 'Intitulé repris du cahier des charges ALTAIR. Source officielle, contenu et conditions à documenter, puis à valider par un professionnel.', NULL, 'a_documenter', NULL, NULL, 'ALTAIR_MASTER_PLAN.md §15.7 l.918 ; ALTAIR_PROGRESS.md (15.6 / 15.7)', '2026-11-29', NULL, 'non_validee', NULL, false),
('CONSO-PRIX', 'Affichage des prix', 'consommateurs', 'Intitulé repris du cahier des charges ALTAIR. Source officielle, contenu et conditions à documenter, puis à valider par un professionnel.', NULL, 'a_documenter', NULL, NULL, 'ALTAIR_MASTER_PLAN.md §15.7 l.913', '2026-11-29', NULL, 'non_validee', NULL, false),
('CONSO-EAU', 'Information sur l''eau potable gratuite', 'consommateurs', 'Intitulé repris du cahier des charges ALTAIR. Source officielle, contenu et conditions à documenter, puis à valider par un professionnel.', NULL, 'a_documenter', NULL, NULL, 'ALTAIR_MASTER_PLAN.md §15.7 l.916', '2026-11-29', NULL, 'non_validee', NULL, false),
('LIC-DEBIT-BOISSONS', 'Licence de débit de boissons et permis d''exploitation', 'licences', 'Intitulé repris du cahier des charges ALTAIR. Source officielle, contenu et conditions à documenter, puis à valider par un professionnel.', '{"requires": ["alcohol_licence"]}'::jsonb, 'a_documenter', NULL, NULL, 'ALTAIR_MASTER_PLAN.md §15.8 l.938 à l.943', '2026-11-29', NULL, 'non_validee', NULL, false),
('LIC-TERRASSE', 'Autorisation de terrasse / occupation du domaine public', 'licences', 'Intitulé repris du cahier des charges ALTAIR. Source officielle, contenu et conditions à documenter, puis à valider par un professionnel.', '{"requires": ["terrace"]}'::jsonb, 'a_documenter', NULL, NULL, 'ALTAIR_MASTER_PLAN.md §15.8 l.946 et l.947', '2026-11-29', NULL, 'non_validee', NULL, false),
('LIC-MUSIQUE', 'Diffusion de musique (SACEM / SPRE)', 'licences', 'Intitulé repris du cahier des charges ALTAIR. Source officielle, contenu et conditions à documenter, puis à valider par un professionnel.', '{"requires": ["music"]}'::jsonb, 'a_documenter', NULL, NULL, 'ALTAIR_MASTER_PLAN.md §15.8 l.956', '2026-11-29', NULL, 'non_validee', NULL, false),
('SEC-REGISTRE-ERP', 'Registre de sécurité ERP', 'securite', 'Intitulé repris du cahier des charges ALTAIR. Source officielle, contenu et conditions à documenter, puis à valider par un professionnel.', '{"requires": ["erp_known"]}'::jsonb, 'a_documenter', NULL, NULL, 'ALTAIR_MASTER_PLAN.md §15.9 l.965', '2026-11-29', NULL, 'non_validee', NULL, false),
('SEC-VERIFICATIONS', 'Vérifications périodiques (extincteurs, électricité, gaz, alarmes)', 'securite', 'Intitulé repris du cahier des charges ALTAIR. Source officielle, contenu et conditions à documenter, puis à valider par un professionnel.', NULL, 'a_documenter', NULL, NULL, 'ALTAIR_MASTER_PLAN.md §15.9 l.974 à l.977', '2026-11-29', NULL, 'non_validee', NULL, false),
('SEC-ACCESSIBILITE', 'Registre public d''accessibilité', 'securite', 'Intitulé repris du cahier des charges ALTAIR. Source officielle, contenu et conditions à documenter, puis à valider par un professionnel.', NULL, 'a_documenter', NULL, NULL, 'ALTAIR_MASTER_PLAN.md §15.9 l.966', '2026-11-29', NULL, 'non_validee', NULL, false),
('AFF-LICENCE', 'Affichage de la licence de débit de boissons', 'affichage', 'Intitulé repris du cahier des charges ALTAIR. Source officielle, contenu et conditions à documenter, puis à valider par un professionnel.', '{"requires": ["alcohol_licence"]}'::jsonb, 'a_documenter', NULL, NULL, 'ALTAIR_MASTER_PLAN.md §15.10 l.1017', '2026-11-29', NULL, 'non_validee', NULL, false),
('AFF-INTERDICTION-FUMER', 'Interdiction de fumer', 'affichage', 'Intitulé repris du cahier des charges ALTAIR. Source officielle, contenu et conditions à documenter, puis à valider par un professionnel.', NULL, 'a_documenter', NULL, NULL, 'ALTAIR_MASTER_PLAN.md §15.10 l.1000 et l.1014', '2026-11-29', NULL, 'non_validee', NULL, false),
('AFF-SALARIES', 'Informations à destination des salariés', 'affichage', 'Intitulé repris du cahier des charges ALTAIR. Source officielle, contenu et conditions à documenter, puis à valider par un professionnel.', '{"requires": ["employees"]}'::jsonb, 'a_documenter', NULL, NULL, 'ALTAIR_MASTER_PLAN.md §15.10 l.995 à l.1009', '2026-11-29', NULL, 'non_validee', NULL, false),
('FIS-JUSTIFICATIFS-CAISSE', 'Justificatifs du logiciel de caisse', 'fiscal', 'Intitulé repris du cahier des charges ALTAIR. Source officielle, contenu et conditions à documenter, puis à valider par un professionnel.', NULL, 'a_documenter', NULL, NULL, 'ALTAIR_MASTER_PLAN.md §15.5 l.850 ; ALTAIR_PROGRESS.md (15.5 Fiscal)', '2026-11-29', NULL, 'non_validee', NULL, false),
('FIS-CFE', 'Cotisation foncière des entreprises (CFE)', 'fiscal', 'Intitulé repris du cahier des charges ALTAIR. Source officielle, contenu et conditions à documenter, puis à valider par un professionnel.', NULL, 'a_documenter', NULL, NULL, 'ALTAIR_MASTER_PLAN.md §15.5 l.807', '2026-11-29', NULL, 'non_validee', NULL, false),
('RGPD-VIDEOSURVEILLANCE', 'Vidéosurveillance', 'donnees_personnelles', 'Intitulé repris du cahier des charges ALTAIR. Source officielle, contenu et conditions à documenter, puis à valider par un professionnel.', '{"requires": ["cameras"]}'::jsonb, 'a_documenter', NULL, NULL, 'ALTAIR_MASTER_PLAN.md §15.10 l.1024 ; §15.13 l.1098', '2026-11-29', NULL, 'non_validee', NULL, false),
('ENV-BIODECHETS', 'Tri et collecte des biodéchets et huiles usagées', 'environnement', 'Intitulé repris du cahier des charges ALTAIR. Source officielle, contenu et conditions à documenter, puis à valider par un professionnel.', NULL, 'a_documenter', NULL, NULL, 'ALTAIR_MASTER_PLAN.md §15.11 l.1047 et l.1048', '2026-11-29', NULL, 'non_validee', NULL, false)
ON CONFLICT ("code") DO NOTHING;
