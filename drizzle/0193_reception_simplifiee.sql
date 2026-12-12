ALTER TABLE "reception_controls" ADD COLUMN "goods" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "reception_controls" ADD COLUMN "declared_conform" boolean;--> statement-breakpoint
ALTER TABLE "reception_controls" ADD COLUMN "problem" text;--> statement-breakpoint
ALTER TABLE "reception_controls" ADD COLUMN "replaces_id" uuid;--> statement-breakpoint
ALTER TABLE "reception_controls" ADD CONSTRAINT "reception_controls_replaces_id_reception_controls_id_fk" FOREIGN KEY ("replaces_id") REFERENCES "public"."reception_controls"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "reception_controls_replaces_idx" ON "reception_controls" USING btree ("replaces_id");