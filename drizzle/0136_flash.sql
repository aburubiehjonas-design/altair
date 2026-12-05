CREATE TABLE "flash_photos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"flash_id" uuid NOT NULL,
	"slot" text NOT NULL,
	"data" "bytea" NOT NULL,
	"mime" text NOT NULL,
	"uploaded_by" uuid,
	"uploaded_at" timestamp with time zone DEFAULT now() NOT NULL,
	"removed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "flash_reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"day" date NOT NULL,
	"kind" text NOT NULL,
	"status" text DEFAULT 'brouillon' NOT NULL,
	"manual" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"snapshot" jsonb,
	"message" text,
	"version" integer DEFAULT 1 NOT NULL,
	"validated_by" uuid,
	"validated_at" timestamp with time zone,
	"shared_by" uuid,
	"shared_at" timestamp with time zone,
	"share_channel" text,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "flash_reports_kind_ck" CHECK ("flash_reports"."kind" IN ('lets_start', 'avant_midi', 'flash_16h', 'fermeture')),
	CONSTRAINT "flash_reports_status_ck" CHECK ("flash_reports"."status" IN ('brouillon', 'valide', 'partage')),
	CONSTRAINT "flash_reports_share_ck" CHECK ("flash_reports"."share_channel" IS NULL OR "flash_reports"."share_channel" IN ('whatsapp', 'copie'))
);
--> statement-breakpoint
CREATE TABLE "flash_settings" (
	"establishment_id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"settings" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "flash_photos" ADD CONSTRAINT "flash_photos_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flash_photos" ADD CONSTRAINT "flash_photos_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flash_photos" ADD CONSTRAINT "flash_photos_flash_id_flash_reports_id_fk" FOREIGN KEY ("flash_id") REFERENCES "public"."flash_reports"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flash_photos" ADD CONSTRAINT "flash_photos_uploaded_by_users_id_fk" FOREIGN KEY ("uploaded_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flash_reports" ADD CONSTRAINT "flash_reports_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flash_reports" ADD CONSTRAINT "flash_reports_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flash_reports" ADD CONSTRAINT "flash_reports_validated_by_users_id_fk" FOREIGN KEY ("validated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flash_reports" ADD CONSTRAINT "flash_reports_shared_by_users_id_fk" FOREIGN KEY ("shared_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flash_reports" ADD CONSTRAINT "flash_reports_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flash_reports" ADD CONSTRAINT "flash_reports_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flash_settings" ADD CONSTRAINT "flash_settings_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flash_settings" ADD CONSTRAINT "flash_settings_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flash_settings" ADD CONSTRAINT "flash_settings_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "flash_photos_flash_idx" ON "flash_photos" USING btree ("flash_id","slot");--> statement-breakpoint
CREATE INDEX "flash_photos_org_idx" ON "flash_photos" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "flash_photos_est_idx" ON "flash_photos" USING btree ("establishment_id");--> statement-breakpoint
CREATE UNIQUE INDEX "flash_reports_uq" ON "flash_reports" USING btree ("establishment_id","day","kind");--> statement-breakpoint
CREATE INDEX "flash_reports_org_day_idx" ON "flash_reports" USING btree ("organization_id","day");--> statement-breakpoint
CREATE INDEX "flash_settings_org_idx" ON "flash_settings" USING btree ("organization_id");--> statement-breakpoint
SELECT altair_enable_tenant_rls();
