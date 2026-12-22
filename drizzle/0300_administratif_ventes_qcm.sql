-- v0.802 : Administratif, étapes de vente de l'établissement, QCM de la semaine et réponses des salariés (effacés après 12 mois).
CREATE TABLE "sales_guides" (
	"establishment_id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"steps" jsonb NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"quiz_enabled" boolean DEFAULT false NOT NULL,
	"quiz_since" date,
	"quiz_size" integer DEFAULT 10 NOT NULL,
	"quiz_days" integer[] DEFAULT '{1}'::integer[] NOT NULL,
	"quiz_positions" text[] DEFAULT '{}'::text[] NOT NULL,
	"quiz_draw" integer DEFAULT 0 NOT NULL,
	"quiz_custom" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"updated_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sales_guides_size_ck" CHECK ("sales_guides"."quiz_size" IN (10, 20)),
	CONSTRAINT "sales_guides_days_ck" CHECK ("sales_guides"."quiz_days" <@ '{1,2,3,4,5,6,7}'::integer[])
);
--> statement-breakpoint
CREATE TABLE "sales_quiz_answers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"quiz_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"picks" integer[] NOT NULL,
	"correct" integer NOT NULL,
	"total" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sales_quiz_answers_ck" CHECK ("sales_quiz_answers"."correct" >= 0 AND "sales_quiz_answers"."correct" <= "sales_quiz_answers"."total" AND cardinality("sales_quiz_answers"."picks") = "sales_quiz_answers"."total")
);
--> statement-breakpoint
CREATE TABLE "sales_quizzes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"day" date NOT NULL,
	"steps_version" integer NOT NULL,
	"questions" jsonb NOT NULL,
	"step_titles" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "sales_guides" ADD CONSTRAINT "sales_guides_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_guides" ADD CONSTRAINT "sales_guides_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_guides" ADD CONSTRAINT "sales_guides_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_quiz_answers" ADD CONSTRAINT "sales_quiz_answers_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_quiz_answers" ADD CONSTRAINT "sales_quiz_answers_quiz_id_sales_quizzes_id_fk" FOREIGN KEY ("quiz_id") REFERENCES "public"."sales_quizzes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_quiz_answers" ADD CONSTRAINT "sales_quiz_answers_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_quizzes" ADD CONSTRAINT "sales_quizzes_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_quizzes" ADD CONSTRAINT "sales_quizzes_establishment_id_establishments_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "sales_guides_organization_fkx" ON "sales_guides" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "sales_guides_updated_by_fkx" ON "sales_guides" USING btree ("updated_by");--> statement-breakpoint
CREATE UNIQUE INDEX "sales_quiz_answers_uq" ON "sales_quiz_answers" USING btree ("quiz_id","employee_id");--> statement-breakpoint
CREATE INDEX "sales_quiz_answers_employee_fkx" ON "sales_quiz_answers" USING btree ("employee_id");--> statement-breakpoint
CREATE INDEX "sales_quiz_answers_organization_fkx" ON "sales_quiz_answers" USING btree ("organization_id");--> statement-breakpoint
CREATE UNIQUE INDEX "sales_quizzes_uq" ON "sales_quizzes" USING btree ("establishment_id","day");--> statement-breakpoint
CREATE INDEX "sales_quizzes_organization_fkx" ON "sales_quizzes" USING btree ("organization_id");--> statement-breakpoint
-- Isolation par organisation (ADR-180).
SELECT altair_enable_tenant_rls();
