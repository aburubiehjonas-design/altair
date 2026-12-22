ALTER TABLE "feedback_items" DROP CONSTRAINT "feedback_items_kind_ck";--> statement-breakpoint
ALTER TABLE "feedback_items" ADD COLUMN "establishment_id" uuid;--> statement-breakpoint
ALTER TABLE "feedback_items" ADD CONSTRAINT "feedback_items_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "feedback_items_establishment_idx" ON "feedback_items" USING btree ("establishment_id");--> statement-breakpoint
CREATE INDEX "feedback_items_created_idx" ON "feedback_items" USING btree ("created_at");--> statement-breakpoint
ALTER TABLE "feedback_items" ADD CONSTRAINT "feedback_items_kind_ck" CHECK ("feedback_items"."kind" IN ('idee', 'modification', 'probleme', 'question'));