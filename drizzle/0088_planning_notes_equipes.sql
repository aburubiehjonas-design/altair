CREATE TABLE "planning_day_notes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"date" date NOT NULL,
	"text" text NOT NULL,
	"updated_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "planning_day_notes_len_ck" CHECK (char_length("planning_day_notes"."text") BETWEEN 1 AND 500)
);
--> statement-breakpoint
ALTER TABLE "planning_weeks" ADD COLUMN "published_teams" text[];--> statement-breakpoint
ALTER TABLE "planning_weeks" ADD COLUMN "published_pdf" "bytea";--> statement-breakpoint
ALTER TABLE "planning_day_notes" ADD CONSTRAINT "planning_day_notes_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "planning_day_notes" ADD CONSTRAINT "planning_day_notes_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "planning_day_notes" ADD CONSTRAINT "planning_day_notes_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "planning_day_notes_uq" ON "planning_day_notes" USING btree ("establishment_id","date");