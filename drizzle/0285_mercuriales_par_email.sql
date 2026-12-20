CREATE TABLE "price_list_inboxes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"token" text NOT NULL,
	"group_id" uuid,
	"establishment_id" uuid,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"disabled_at" timestamp with time zone,
	CONSTRAINT "price_list_inboxes_target_ck" CHECK (("price_list_inboxes"."group_id" IS NULL) <> ("price_list_inboxes"."establishment_id" IS NULL)),
	CONSTRAINT "price_list_inboxes_token_ck" CHECK ("price_list_inboxes"."token" ~ '^[a-z0-9]{8}$')
);
--> statement-breakpoint
CREATE TABLE "price_list_mail_results" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"mail_id" uuid NOT NULL,
	"supplier_id" uuid,
	"status" text NOT NULL,
	"applied" integer DEFAULT 0 NOT NULL,
	"increases" integer DEFAULT 0 NOT NULL,
	"pending" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"reviewed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "price_list_mail_results_status_ck" CHECK ("price_list_mail_results"."status" IN ('appliquee', 'a_verifier', 'fournisseur_inconnu', 'erreur')),
	CONSTRAINT "price_list_mail_results_counts_ck" CHECK ("price_list_mail_results"."applied" >= 0 AND "price_list_mail_results"."increases" >= 0)
);
--> statement-breakpoint
CREATE TABLE "price_list_mails" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"inbox_id" uuid NOT NULL,
	"message_id" text NOT NULL,
	"from_address" text,
	"subject" text,
	"received_at" timestamp with time zone NOT NULL,
	"file_name" text,
	"mime" text,
	"content" "bytea",
	"status" text NOT NULL,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "price_list_mails_status_ck" CHECK ("price_list_mails"."status" IN ('traite', 'sans_piece', 'illisible', 'erreur'))
);
--> statement-breakpoint
ALTER TABLE "price_list_inboxes" ADD CONSTRAINT "price_list_inboxes_group_id_establishment_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."establishment_groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_list_inboxes" ADD CONSTRAINT "price_list_inboxes_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_list_inboxes" ADD CONSTRAINT "price_list_inboxes_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_list_mail_results" ADD CONSTRAINT "price_list_mail_results_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_list_mail_results" ADD CONSTRAINT "price_list_mail_results_mail_id_price_list_mails_id_fk" FOREIGN KEY ("mail_id") REFERENCES "public"."price_list_mails"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_list_mail_results" ADD CONSTRAINT "price_list_mail_results_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_list_mails" ADD CONSTRAINT "price_list_mails_inbox_id_price_list_inboxes_id_fk" FOREIGN KEY ("inbox_id") REFERENCES "public"."price_list_inboxes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "price_list_inboxes_token_uq" ON "price_list_inboxes" USING btree ("token");--> statement-breakpoint
CREATE UNIQUE INDEX "price_list_inboxes_group_uq" ON "price_list_inboxes" USING btree ("group_id") WHERE "price_list_inboxes"."disabled_at" IS NULL AND "price_list_inboxes"."group_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "price_list_inboxes_est_uq" ON "price_list_inboxes" USING btree ("establishment_id") WHERE "price_list_inboxes"."disabled_at" IS NULL AND "price_list_inboxes"."establishment_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "price_list_mail_results_uq" ON "price_list_mail_results" USING btree ("mail_id","organization_id");--> statement-breakpoint
CREATE INDEX "price_list_mail_results_org_idx" ON "price_list_mail_results" USING btree ("organization_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "price_list_mails_msg_uq" ON "price_list_mails" USING btree ("inbox_id","message_id");--> statement-breakpoint
CREATE INDEX "price_list_inboxes_created_by_idx" ON "price_list_inboxes" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "price_list_mail_results_supplier_idx" ON "price_list_mail_results" USING btree ("supplier_id");--> statement-breakpoint
CREATE INDEX "price_list_inboxes_group_idx" ON "price_list_inboxes" USING btree ("group_id");--> statement-breakpoint
CREATE INDEX "price_list_inboxes_est_idx" ON "price_list_inboxes" USING btree ("establishment_id");--> statement-breakpoint
SELECT altair_enable_tenant_rls();
