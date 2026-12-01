CREATE TABLE "cash_counts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"business_day" date NOT NULL,
	"kind" text NOT NULL,
	"denominations" jsonb NOT NULL,
	"counted_total" numeric(12, 2) NOT NULL,
	"comment" text,
	"photo" "bytea",
	"photo_mime" text,
	"counted_by" uuid NOT NULL,
	"counted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"cancelled_at" timestamp with time zone,
	"cancelled_by" uuid,
	"cancel_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cash_counts_kind_ck" CHECK ("cash_counts"."kind" IN ('fermeture', 'ouverture')),
	CONSTRAINT "cash_counts_amounts_ck" CHECK ("cash_counts"."counted_total" >= 0)
);
--> statement-breakpoint
CREATE TABLE "cash_withdrawals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"business_day" date NOT NULL,
	"kind" text NOT NULL,
	"amount" numeric(12, 2) NOT NULL,
	"label" text NOT NULL,
	"photo" "bytea",
	"photo_mime" text,
	"recorded_by" uuid NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	"cancelled_at" timestamp with time zone,
	"cancelled_by" uuid,
	"cancel_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cash_withdrawals_kind_ck" CHECK ("cash_withdrawals"."kind" IN ('fournisseur', 'banque', 'pourboires', 'avance', 'autre')),
	CONSTRAINT "cash_withdrawals_amount_ck" CHECK ("cash_withdrawals"."amount" > 0)
);
--> statement-breakpoint
CREATE TABLE "checklist_run_photos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"item_index" integer NOT NULL,
	"photo" "bytea" NOT NULL,
	"mime" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "incidents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"severity" text NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"actions_taken" text,
	"occurred_at" timestamp with time zone NOT NULL,
	"photo" "bytea",
	"photo_mime" text,
	"status" text DEFAULT 'ouvert' NOT NULL,
	"reported_by" uuid NOT NULL,
	"reported_at" timestamp with time zone DEFAULT now() NOT NULL,
	"closed_at" timestamp with time zone,
	"closed_by" uuid,
	"follow_up" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "incidents_kind_ck" CHECK ("incidents"."kind" IN ('client', 'accident', 'casse', 'vol', 'securite', 'hygiene', 'livraison', 'autre')),
	CONSTRAINT "incidents_severity_ck" CHECK ("incidents"."severity" IN ('mineur', 'important', 'grave')),
	CONSTRAINT "incidents_status_ck" CHECK ("incidents"."status" IN ('ouvert', 'clos')),
	CONSTRAINT "incidents_closed_ck" CHECK ("incidents"."status" = 'ouvert' OR ("incidents"."closed_at" IS NOT NULL AND "incidents"."follow_up" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "logbook_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"category" text DEFAULT 'info' NOT NULL,
	"team" text,
	"body" text NOT NULL,
	"important" boolean DEFAULT false NOT NULL,
	"photo" "bytea",
	"photo_mime" text,
	"author_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"done_at" timestamp with time zone,
	"done_by" uuid,
	"done_note" text,
	CONSTRAINT "logbook_entries_category_ck" CHECK ("logbook_entries"."category" IN ('info', 'a_traiter', 'client', 'livraison', 'equipe'))
);
--> statement-breakpoint
CREATE TABLE "logbook_reads" (
	"entry_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"read_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "logbook_reads_entry_id_user_id_pk" PRIMARY KEY("entry_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "checklist_runs" ADD COLUMN "moment" text;--> statement-breakpoint
ALTER TABLE "checklist_runs" ADD COLUMN "photo_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "checklist_templates" ADD COLUMN "moment" text;--> statement-breakpoint
ALTER TABLE "checklist_templates" ADD COLUMN "team" text;--> statement-breakpoint
ALTER TABLE "checklist_templates" ADD COLUMN "photo_items" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "task_completions" ADD COLUMN "photo" "bytea";--> statement-breakpoint
ALTER TABLE "task_completions" ADD COLUMN "photo_mime" text;--> statement-breakpoint
ALTER TABLE "task_definitions" ADD COLUMN "team" text;--> statement-breakpoint
ALTER TABLE "task_definitions" ADD COLUMN "photo_required" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "cash_counts" ADD CONSTRAINT "cash_counts_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_counts" ADD CONSTRAINT "cash_counts_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_counts" ADD CONSTRAINT "cash_counts_counted_by_users_id_fk" FOREIGN KEY ("counted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_counts" ADD CONSTRAINT "cash_counts_cancelled_by_users_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_withdrawals" ADD CONSTRAINT "cash_withdrawals_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_withdrawals" ADD CONSTRAINT "cash_withdrawals_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_withdrawals" ADD CONSTRAINT "cash_withdrawals_recorded_by_users_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_withdrawals" ADD CONSTRAINT "cash_withdrawals_cancelled_by_users_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "checklist_run_photos" ADD CONSTRAINT "checklist_run_photos_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "checklist_run_photos" ADD CONSTRAINT "checklist_run_photos_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "checklist_run_photos" ADD CONSTRAINT "checklist_run_photos_run_id_checklist_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."checklist_runs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "incidents" ADD CONSTRAINT "incidents_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "incidents" ADD CONSTRAINT "incidents_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "incidents" ADD CONSTRAINT "incidents_reported_by_users_id_fk" FOREIGN KEY ("reported_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "incidents" ADD CONSTRAINT "incidents_closed_by_users_id_fk" FOREIGN KEY ("closed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "logbook_entries" ADD CONSTRAINT "logbook_entries_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "logbook_entries" ADD CONSTRAINT "logbook_entries_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "logbook_entries" ADD CONSTRAINT "logbook_entries_author_id_users_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "logbook_entries" ADD CONSTRAINT "logbook_entries_done_by_users_id_fk" FOREIGN KEY ("done_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "logbook_reads" ADD CONSTRAINT "logbook_reads_entry_id_logbook_entries_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."logbook_entries"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "logbook_reads" ADD CONSTRAINT "logbook_reads_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "cash_counts_est_idx" ON "cash_counts" USING btree ("organization_id","establishment_id","business_day");--> statement-breakpoint
CREATE INDEX "cash_withdrawals_est_idx" ON "cash_withdrawals" USING btree ("organization_id","establishment_id","business_day");--> statement-breakpoint
CREATE UNIQUE INDEX "checklist_run_photos_uq" ON "checklist_run_photos" USING btree ("run_id","item_index");--> statement-breakpoint
CREATE INDEX "incidents_est_idx" ON "incidents" USING btree ("organization_id","establishment_id","occurred_at");--> statement-breakpoint
CREATE INDEX "logbook_entries_est_idx" ON "logbook_entries" USING btree ("organization_id","establishment_id","created_at");--> statement-breakpoint
ALTER TABLE "checklist_templates" ADD CONSTRAINT "checklist_templates_moment_ck" CHECK ("checklist_templates"."moment" IS NULL OR "checklist_templates"."moment" IN ('ouverture', 'service', 'fermeture'));--> statement-breakpoint
CREATE TRIGGER cash_counts_cancel_only BEFORE UPDATE ON cash_counts
  FOR EACH ROW EXECUTE FUNCTION altair_haccp_cancel_only();
--> statement-breakpoint
CREATE TRIGGER cash_counts_no_delete BEFORE DELETE ON cash_counts
  FOR EACH ROW EXECUTE FUNCTION altair_forbid_mutation();
--> statement-breakpoint
CREATE TRIGGER checklist_run_photos_immutable BEFORE UPDATE OR DELETE ON checklist_run_photos
  FOR EACH ROW EXECUTE FUNCTION altair_forbid_mutation();
--> statement-breakpoint
CREATE TRIGGER incidents_no_delete BEFORE DELETE ON incidents
  FOR EACH ROW EXECUTE FUNCTION altair_forbid_mutation();
--> statement-breakpoint
CREATE TRIGGER logbook_entries_no_delete BEFORE DELETE ON logbook_entries
  FOR EACH ROW EXECUTE FUNCTION altair_forbid_mutation();

--> statement-breakpoint
CREATE TRIGGER cash_withdrawals_cancel_only BEFORE UPDATE ON cash_withdrawals
  FOR EACH ROW EXECUTE FUNCTION altair_haccp_cancel_only();
--> statement-breakpoint
CREATE TRIGGER cash_withdrawals_no_delete BEFORE DELETE ON cash_withdrawals
  FOR EACH ROW EXECUTE FUNCTION altair_forbid_mutation();
