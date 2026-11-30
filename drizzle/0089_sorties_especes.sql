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
ALTER TABLE "cash_withdrawals" ADD CONSTRAINT "cash_withdrawals_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_withdrawals" ADD CONSTRAINT "cash_withdrawals_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_withdrawals" ADD CONSTRAINT "cash_withdrawals_recorded_by_users_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_withdrawals" ADD CONSTRAINT "cash_withdrawals_cancelled_by_users_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "cash_withdrawals_est_idx" ON "cash_withdrawals" USING btree ("organization_id","establishment_id","business_day");--> statement-breakpoint
CREATE TRIGGER cash_withdrawals_cancel_only BEFORE UPDATE ON cash_withdrawals
  FOR EACH ROW EXECUTE FUNCTION altair_haccp_cancel_only();
--> statement-breakpoint
CREATE TRIGGER cash_withdrawals_no_delete BEFORE DELETE ON cash_withdrawals
  FOR EACH ROW EXECUTE FUNCTION altair_forbid_mutation();
