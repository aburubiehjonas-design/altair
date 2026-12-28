CREATE TABLE "trace_label_outcomes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"trace_label_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"recorded_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"removed_at" timestamp with time zone,
	"removed_by" uuid,
	CONSTRAINT "trace_label_outcomes_kind_ck" CHECK ("trace_label_outcomes"."kind" IN ('fini', 'jete'))
);
--> statement-breakpoint
ALTER TABLE "trace_label_outcomes" ADD CONSTRAINT "trace_label_outcomes_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trace_label_outcomes" ADD CONSTRAINT "trace_label_outcomes_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trace_label_outcomes" ADD CONSTRAINT "trace_label_outcomes_trace_label_id_trace_labels_id_fk" FOREIGN KEY ("trace_label_id") REFERENCES "public"."trace_labels"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trace_label_outcomes" ADD CONSTRAINT "trace_label_outcomes_recorded_by_users_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trace_label_outcomes" ADD CONSTRAINT "trace_label_outcomes_removed_by_users_id_fk" FOREIGN KEY ("removed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "trace_label_outcomes_live_uq" ON "trace_label_outcomes" USING btree ("trace_label_id") WHERE "trace_label_outcomes"."removed_at" IS NULL;--> statement-breakpoint
CREATE INDEX "trace_label_outcomes_label_idx" ON "trace_label_outcomes" USING btree ("trace_label_id");--> statement-breakpoint
CREATE INDEX "trace_label_outcomes_est_idx" ON "trace_label_outcomes" USING btree ("establishment_id");--> statement-breakpoint
CREATE INDEX "trace_label_outcomes_org_idx" ON "trace_label_outcomes" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "trace_label_outcomes_recorded_by_fkx" ON "trace_label_outcomes" USING btree ("recorded_by");--> statement-breakpoint
CREATE INDEX "trace_label_outcomes_removed_by_fkx" ON "trace_label_outcomes" USING btree ("removed_by");--> statement-breakpoint
-- Clés « même restaurant » (ARC-02) : une sortie ne peut pas citer l'étiquette d'un autre restaurant.
ALTER TABLE "trace_label_outcomes" ADD CONSTRAINT "trace_label_outcomes_establishment_id_org_fk" FOREIGN KEY ("organization_id", "establishment_id") REFERENCES "public"."establishments"("organization_id", "id");--> statement-breakpoint
ALTER TABLE "trace_label_outcomes" ADD CONSTRAINT "trace_label_outcomes_trace_label_id_org_fk" FOREIGN KEY ("organization_id", "trace_label_id") REFERENCES "public"."trace_labels"("organization_id", "id");--> statement-breakpoint
-- Comme les photos d'étiquettes : jamais modifiée ni effacée, une erreur se retire une fois (removed_at, removed_by).
CREATE TRIGGER trace_label_outcomes_guard BEFORE UPDATE OR DELETE ON trace_label_outcomes
  FOR EACH ROW EXECUTE FUNCTION altair_removal_only_guard();
--> statement-breakpoint
CREATE TRIGGER trace_label_outcomes_no_truncate BEFORE TRUNCATE ON trace_label_outcomes
  FOR EACH STATEMENT EXECUTE FUNCTION altair_forbid_truncate();
--> statement-breakpoint
SELECT altair_enable_tenant_rls();
