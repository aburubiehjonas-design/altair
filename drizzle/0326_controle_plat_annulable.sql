ALTER TABLE "dish_quality_checks" ADD COLUMN "cancelled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "dish_quality_checks" ADD COLUMN "cancelled_by" uuid;--> statement-breakpoint
ALTER TABLE "dish_quality_checks" ADD COLUMN "cancel_reason" text;--> statement-breakpoint
ALTER TABLE "dish_quality_checks" ADD CONSTRAINT "dish_quality_checks_cancelled_by_users_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "dish_quality_checks_cancelled_by_fkx" ON "dish_quality_checks" USING btree ("cancelled_by");--> statement-breakpoint
ALTER TABLE "dish_quality_checks" ADD CONSTRAINT "dish_quality_checks_cancel_ck" CHECK ("dish_quality_checks"."cancelled_at" IS NULL OR ("dish_quality_checks"."cancelled_by" IS NOT NULL AND "dish_quality_checks"."cancel_reason" IS NOT NULL));--> statement-breakpoint
-- Même garde que les autres registres HACCP : une ligne s'annule avec un motif, elle ne se modifie ni ne se supprime.
CREATE TRIGGER dish_quality_checks_cancel_only BEFORE UPDATE ON dish_quality_checks
  FOR EACH ROW EXECUTE FUNCTION altair_haccp_cancel_only();--> statement-breakpoint
CREATE TRIGGER dish_quality_checks_no_delete BEFORE DELETE ON dish_quality_checks
  FOR EACH ROW EXECUTE FUNCTION altair_forbid_mutation();--> statement-breakpoint
CREATE TRIGGER dish_quality_checks_no_truncate BEFORE TRUNCATE ON dish_quality_checks
  FOR EACH STATEMENT EXECUTE FUNCTION altair_forbid_truncate();
