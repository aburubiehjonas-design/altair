CREATE TABLE "kitchen_labels" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"recipe_id" uuid,
	"item_id" uuid,
	"product_label" text NOT NULL,
	"lot_number" text NOT NULL,
	"supplier_lot" text,
	"produced_at" timestamp with time zone NOT NULL,
	"dlc" date NOT NULL,
	"original_dlc" date,
	"shelf_life_days" smallint NOT NULL,
	"service" text,
	"quantity" text,
	"allergens" text[] DEFAULT '{}'::text[] NOT NULL,
	"allergen_traces" text[] DEFAULT '{}'::text[] NOT NULL,
	"ingredients" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"storage_note" text,
	"format" text NOT NULL,
	"copies" smallint DEFAULT 1 NOT NULL,
	"trace_label_id" uuid,
	"printed_by" uuid NOT NULL,
	"cancelled_at" timestamp with time zone,
	"cancelled_by" uuid,
	"cancel_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "kitchen_labels_kind_ck" CHECK ("kitchen_labels"."kind" IN ('production', 'ouverture', 'temoin')),
	CONSTRAINT "kitchen_labels_format_ck" CHECK ("kitchen_labels"."format" IN ('62x29', '62x100', '102x152')),
	CONSTRAINT "kitchen_labels_copies_ck" CHECK ("kitchen_labels"."copies" BETWEEN 1 AND 50 AND "kitchen_labels"."shelf_life_days" BETWEEN 0 AND 90),
	CONSTRAINT "kitchen_labels_service_ck" CHECK ("kitchen_labels"."service" IS NULL OR "kitchen_labels"."service" IN ('midi', 'soir'))
);
--> statement-breakpoint
CREATE TABLE "staff_meals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"meal_date" date NOT NULL,
	"service" text,
	"employee_id" uuid,
	"beneficiary_name" text,
	"recipe_id" uuid,
	"dish_label" text NOT NULL,
	"portions" numeric(10, 2) DEFAULT '1' NOT NULL,
	"pricing" text NOT NULL,
	"unit_cost" numeric(19, 6),
	"total_cost" numeric(19, 4),
	"amount_paid" numeric(19, 4) DEFAULT '0' NOT NULL,
	"meal_value" numeric(19, 4),
	"comment" text,
	"created_by" uuid NOT NULL,
	"cancelled_at" timestamp with time zone,
	"cancelled_by" uuid,
	"cancel_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "staff_meals_pricing_ck" CHECK ("staff_meals"."pricing" IN ('offert', 'cout', 'prix_libre')),
	CONSTRAINT "staff_meals_beneficiary_ck" CHECK (("staff_meals"."employee_id" IS NULL) <> ("staff_meals"."beneficiary_name" IS NULL)),
	CONSTRAINT "staff_meals_amounts_ck" CHECK ("staff_meals"."portions" > 0 AND "staff_meals"."portions" <= 20 AND "staff_meals"."amount_paid" >= 0 AND ("staff_meals"."pricing" <> 'offert' OR "staff_meals"."amount_paid" = 0)),
	CONSTRAINT "staff_meals_service_ck" CHECK ("staff_meals"."service" IS NULL OR "staff_meals"."service" IN ('midi', 'soir'))
);
--> statement-breakpoint
ALTER TABLE "purchase_items" ADD COLUMN "opened_shelf_life_days" smallint;--> statement-breakpoint
ALTER TABLE "recipes" ADD COLUMN "shelf_life_days" smallint;--> statement-breakpoint
ALTER TABLE "recipes" ADD COLUMN "storage_note" text;--> statement-breakpoint
ALTER TABLE "kitchen_labels" ADD CONSTRAINT "kitchen_labels_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kitchen_labels" ADD CONSTRAINT "kitchen_labels_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kitchen_labels" ADD CONSTRAINT "kitchen_labels_recipe_id_recipes_id_fk" FOREIGN KEY ("recipe_id") REFERENCES "public"."recipes"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kitchen_labels" ADD CONSTRAINT "kitchen_labels_item_id_purchase_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."purchase_items"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kitchen_labels" ADD CONSTRAINT "kitchen_labels_trace_label_id_trace_labels_id_fk" FOREIGN KEY ("trace_label_id") REFERENCES "public"."trace_labels"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kitchen_labels" ADD CONSTRAINT "kitchen_labels_printed_by_users_id_fk" FOREIGN KEY ("printed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kitchen_labels" ADD CONSTRAINT "kitchen_labels_cancelled_by_users_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_meals" ADD CONSTRAINT "staff_meals_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_meals" ADD CONSTRAINT "staff_meals_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_meals" ADD CONSTRAINT "staff_meals_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_meals" ADD CONSTRAINT "staff_meals_recipe_id_recipes_id_fk" FOREIGN KEY ("recipe_id") REFERENCES "public"."recipes"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_meals" ADD CONSTRAINT "staff_meals_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_meals" ADD CONSTRAINT "staff_meals_cancelled_by_users_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "kitchen_labels_est_idx" ON "kitchen_labels" USING btree ("organization_id","establishment_id","produced_at");--> statement-breakpoint
CREATE UNIQUE INDEX "kitchen_labels_lot_uq" ON "kitchen_labels" USING btree ("establishment_id","lot_number");--> statement-breakpoint
CREATE INDEX "staff_meals_est_idx" ON "staff_meals" USING btree ("organization_id","establishment_id","meal_date");--> statement-breakpoint
CREATE INDEX "staff_meals_emp_idx" ON "staff_meals" USING btree ("employee_id","meal_date");--> statement-breakpoint
ALTER TABLE "purchase_items" ADD CONSTRAINT "purchase_items_opened_life_ck" CHECK ("purchase_items"."opened_shelf_life_days" IS NULL OR "purchase_items"."opened_shelf_life_days" BETWEEN 1 AND 60);--> statement-breakpoint
ALTER TABLE "recipes" ADD CONSTRAINT "recipes_shelf_life_ck" CHECK ("recipes"."shelf_life_days" IS NULL OR "recipes"."shelf_life_days" BETWEEN 1 AND 90);--> statement-breakpoint
-- Étiquettes cuisine et repas du personnel : jamais modifiés ni supprimés, seule l'annulation avec motif est possible.
CREATE TRIGGER kitchen_labels_cancel_only BEFORE UPDATE ON kitchen_labels
  FOR EACH ROW EXECUTE FUNCTION altair_haccp_cancel_only();
--> statement-breakpoint
CREATE TRIGGER kitchen_labels_no_delete BEFORE DELETE ON kitchen_labels
  FOR EACH ROW EXECUTE FUNCTION altair_forbid_mutation();
--> statement-breakpoint
CREATE TRIGGER staff_meals_cancel_only BEFORE UPDATE ON staff_meals
  FOR EACH ROW EXECUTE FUNCTION altair_haccp_cancel_only();
--> statement-breakpoint
CREATE TRIGGER staff_meals_no_delete BEFORE DELETE ON staff_meals
  FOR EACH ROW EXECUTE FUNCTION altair_forbid_mutation();
--> statement-breakpoint
-- Isolation RLS (ADR-180) : nouvelles tables avec organization_id.
SELECT altair_enable_tenant_rls();
