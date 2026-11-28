CREATE TABLE "quotes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"number" text NOT NULL,
	"title" text NOT NULL,
	"event_kind" text,
	"event_date" date,
	"event_time" text,
	"guests" integer,
	"customer_id" uuid,
	"client_name" text NOT NULL,
	"client_company" text,
	"client_email" text,
	"client_phone" text,
	"client_address" text,
	"status" text DEFAULT 'brouillon' NOT NULL,
	"issued_on" date NOT NULL,
	"valid_until" date NOT NULL,
	"lines" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"total_ht" numeric(19, 4) NOT NULL,
	"total_vat" numeric(19, 4) NOT NULL,
	"total_ttc" numeric(19, 4) NOT NULL,
	"deposit_percent" numeric(5, 2),
	"deposit_amount" numeric(19, 4),
	"deposit_received_on" date,
	"notes" text,
	"terms" text,
	"token_hash" text,
	"sent_at" timestamp with time zone,
	"viewed_at" timestamp with time zone,
	"accepted_at" timestamp with time zone,
	"accepted_name" text,
	"accepted_via" text,
	"accepted_meta" jsonb,
	"refused_reason" text,
	"reservation_id" uuid,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "quotes_status_ck" CHECK ("quotes"."status" IN ('brouillon', 'envoye', 'accepte', 'refuse', 'annule')),
	CONSTRAINT "quotes_valid_ck" CHECK ("quotes"."valid_until" >= "quotes"."issued_on"),
	CONSTRAINT "quotes_guests_ck" CHECK ("quotes"."guests" IS NULL OR "quotes"."guests" > 0)
);
--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_reservation_id_reservations_id_fk" FOREIGN KEY ("reservation_id") REFERENCES "public"."reservations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "quotes_number_uq" ON "quotes" USING btree ("organization_id","number");--> statement-breakpoint
CREATE UNIQUE INDEX "quotes_token_uq" ON "quotes" USING btree ("token_hash") WHERE "quotes"."token_hash" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "quotes_org_idx" ON "quotes" USING btree ("organization_id","establishment_id","status");