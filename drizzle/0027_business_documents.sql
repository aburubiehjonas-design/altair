CREATE TABLE "business_documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"category" text NOT NULL,
	"title" text NOT NULL,
	"party" text,
	"reference" text,
	"issued_on" date,
	"expires_on" date,
	"reminder_days" integer DEFAULT 30 NOT NULL,
	"annual_cost" numeric(19, 4),
	"notes" text,
	"file_name" text,
	"mime" text,
	"size" integer,
	"data" "bytea",
	"sha256" text,
	"replaced_by_id" uuid,
	"archived_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "business_documents_size_ck" CHECK ("business_documents"."size" IS NULL OR "business_documents"."size" <= 5242880),
	CONSTRAINT "business_documents_reminder_ck" CHECK ("business_documents"."reminder_days" BETWEEN 0 AND 365)
);
--> statement-breakpoint
ALTER TABLE "business_documents" ADD CONSTRAINT "business_documents_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_documents" ADD CONSTRAINT "business_documents_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_documents" ADD CONSTRAINT "business_documents_replaced_by_id_business_documents_id_fk" FOREIGN KEY ("replaced_by_id") REFERENCES "public"."business_documents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_documents" ADD CONSTRAINT "business_documents_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "business_documents_org_idx" ON "business_documents" USING btree ("organization_id","establishment_id","expires_on");