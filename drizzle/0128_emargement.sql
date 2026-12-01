CREATE TABLE "clock_event_signatures" (
	"event_id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"mime" text NOT NULL,
	"data" "bytea" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "clock_event_signatures_size_ck" CHECK (octet_length("clock_event_signatures"."data") <= 61440)
);
--> statement-breakpoint
ALTER TABLE "clock_events" ADD COLUMN "meal_taken" boolean;--> statement-breakpoint
ALTER TABLE "tablet_devices" ADD COLUMN "signature_on_punch" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "clock_event_signatures" ADD CONSTRAINT "clock_event_signatures_event_id_clock_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."clock_events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clock_event_signatures" ADD CONSTRAINT "clock_event_signatures_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "clock_event_signatures_org_idx" ON "clock_event_signatures" USING btree ("organization_id","created_at");--> statement-breakpoint
SELECT altair_enable_tenant_rls();
