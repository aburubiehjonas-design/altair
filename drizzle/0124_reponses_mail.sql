CREATE TABLE "mail_reply_drafts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"message_id" uuid NOT NULL,
	"template_id" uuid,
	"to_email" text NOT NULL,
	"subject" text NOT NULL,
	"body" text NOT NULL,
	"status" text DEFAULT 'a_valider' NOT NULL,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"outbox_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mail_reply_drafts_status_ck" CHECK ("mail_reply_drafts"."status" IN ('a_valider', 'envoye', 'ecarte'))
);
--> statement-breakpoint
CREATE TABLE "mail_reply_templates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"name" text NOT NULL,
	"category" text NOT NULL,
	"keyword" text,
	"subject" text NOT NULL,
	"body" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone,
	CONSTRAINT "mail_reply_templates_category_ck" CHECK ("mail_reply_templates"."category" IN ('facture', 'devis', 'attestation', 'reservation', 'commande', 'autre'))
);
--> statement-breakpoint
ALTER TABLE "mail_reply_drafts" ADD CONSTRAINT "mail_reply_drafts_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_reply_drafts" ADD CONSTRAINT "mail_reply_drafts_account_id_mail_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."mail_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_reply_drafts" ADD CONSTRAINT "mail_reply_drafts_message_id_mail_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."mail_messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_reply_drafts" ADD CONSTRAINT "mail_reply_drafts_template_id_mail_reply_templates_id_fk" FOREIGN KEY ("template_id") REFERENCES "public"."mail_reply_templates"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_reply_drafts" ADD CONSTRAINT "mail_reply_drafts_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_reply_templates" ADD CONSTRAINT "mail_reply_templates_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_reply_templates" ADD CONSTRAINT "mail_reply_templates_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "mail_reply_drafts_message_uq" ON "mail_reply_drafts" USING btree ("message_id");--> statement-breakpoint
CREATE INDEX "mail_reply_drafts_org_idx" ON "mail_reply_drafts" USING btree ("organization_id","status","created_at");--> statement-breakpoint
CREATE INDEX "mail_reply_templates_org_idx" ON "mail_reply_templates" USING btree ("organization_id");--> statement-breakpoint
-- Isolation RLS (ADR-180) : nouvelles tables avec organization_id.
SELECT altair_enable_tenant_rls();
