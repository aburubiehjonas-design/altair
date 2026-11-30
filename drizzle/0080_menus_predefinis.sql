CREATE TABLE "set_menus" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"name" text NOT NULL,
	"category" text NOT NULL,
	"occasion" text,
	"description" text,
	"lines" jsonb NOT NULL,
	"min_guests" integer,
	"max_guests" integer,
	"available_from" date,
	"available_to" date,
	"recipe_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "set_menus_category_ck" CHECK ("set_menus"."category" IN ('carte', 'groupe', 'evenement')),
	CONSTRAINT "set_menus_guests_ck" CHECK (("set_menus"."min_guests" IS NULL OR "set_menus"."min_guests" > 0) AND ("set_menus"."max_guests" IS NULL OR "set_menus"."max_guests" > 0) AND ("set_menus"."min_guests" IS NULL OR "set_menus"."max_guests" IS NULL OR "set_menus"."min_guests" <= "set_menus"."max_guests")),
	CONSTRAINT "set_menus_dates_ck" CHECK ("set_menus"."available_from" IS NULL OR "set_menus"."available_to" IS NULL OR "set_menus"."available_from" <= "set_menus"."available_to")
);
--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "set_menu_id" uuid;--> statement-breakpoint
ALTER TABLE "set_menus" ADD CONSTRAINT "set_menus_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "set_menus" ADD CONSTRAINT "set_menus_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "set_menus" ADD CONSTRAINT "set_menus_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "set_menus_est_idx" ON "set_menus" USING btree ("organization_id","establishment_id","category");--> statement-breakpoint
ALTER TABLE "leads" ADD CONSTRAINT "leads_set_menu_id_set_menus_id_fk" FOREIGN KEY ("set_menu_id") REFERENCES "public"."set_menus"("id") ON DELETE set null ON UPDATE no action;