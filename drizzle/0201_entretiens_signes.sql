-- v0.395 : fiche d'entretien de parcours professionnel (5 points L6315-1, cases, signatures tracées du salarié et du responsable).
ALTER TABLE "employee_reviews" ADD COLUMN "competences" text;--> statement-breakpoint
ALTER TABLE "employee_reviews" ADD COLUMN "career" text;--> statement-breakpoint
ALTER TABLE "employee_reviews" ADD COLUMN "evolution_wishes" text;--> statement-breakpoint
ALTER TABLE "employee_reviews" ADD COLUMN "checks" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "employee_reviews" ADD COLUMN "employee_signature" "bytea";--> statement-breakpoint
ALTER TABLE "employee_reviews" ADD COLUMN "employee_signed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "employee_reviews" ADD COLUMN "reviewer_signature" "bytea";--> statement-breakpoint
ALTER TABLE "employee_reviews" ADD COLUMN "reviewer_signed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "employee_reviews" ADD COLUMN "reviewer_signed_by" uuid;--> statement-breakpoint
ALTER TABLE "employee_reviews" ADD CONSTRAINT "employee_reviews_reviewer_signed_by_users_id_fk" FOREIGN KEY ("reviewer_signed_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_reviews" ADD CONSTRAINT "employee_reviews_signatures_ck" CHECK (("employee_reviews"."employee_signature" IS NULL) = ("employee_reviews"."employee_signed_at" IS NULL) AND ("employee_reviews"."reviewer_signature" IS NULL) = ("employee_reviews"."reviewer_signed_at" IS NULL)
    AND coalesce(octet_length("employee_reviews"."employee_signature"), 0) <= 102400 AND coalesce(octet_length("employee_reviews"."reviewer_signature"), 0) <= 102400);--> statement-breakpoint
