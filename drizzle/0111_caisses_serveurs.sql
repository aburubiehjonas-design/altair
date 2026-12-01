CREATE TABLE "waiter_closings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"business_day" date NOT NULL,
	"waiter_label" text NOT NULL,
	"waiter_key" text NOT NULL,
	"groupe" numeric(12, 2) NOT NULL,
	"cb" numeric(12, 2) NOT NULL,
	"especes" numeric(12, 2) NOT NULL,
	"autre" numeric(12, 2) NOT NULL,
	"recorded_by" uuid NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	"cancelled_at" timestamp with time zone,
	"cancelled_by" uuid,
	"cancel_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "waiter_closings_amounts_ck" CHECK ("waiter_closings"."groupe" >= 0 AND "waiter_closings"."cb" >= 0 AND "waiter_closings"."especes" >= 0 AND "waiter_closings"."autre" >= 0),
	CONSTRAINT "waiter_closings_key_ck" CHECK (length("waiter_closings"."waiter_key") BETWEEN 1 AND 120)
);
--> statement-breakpoint
ALTER TABLE "waiter_closings" ADD CONSTRAINT "waiter_closings_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "waiter_closings" ADD CONSTRAINT "waiter_closings_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "waiter_closings" ADD CONSTRAINT "waiter_closings_recorded_by_users_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "waiter_closings" ADD CONSTRAINT "waiter_closings_cancelled_by_users_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "waiter_closings_est_idx" ON "waiter_closings" USING btree ("organization_id","establishment_id","business_day");--> statement-breakpoint
CREATE TRIGGER waiter_closings_cancel_only BEFORE UPDATE ON waiter_closings
  FOR EACH ROW EXECUTE FUNCTION altair_haccp_cancel_only();
--> statement-breakpoint
CREATE TRIGGER waiter_closings_no_delete BEFORE DELETE ON waiter_closings
  FOR EACH ROW EXECUTE FUNCTION altair_forbid_mutation();
