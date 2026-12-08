ALTER TABLE "shift_templates" ADD COLUMN "resume_start" text;--> statement-breakpoint
ALTER TABLE "shift_templates" ADD COLUMN "resume_end" text;--> statement-breakpoint
ALTER TABLE "shift_templates" ADD CONSTRAINT "shift_templates_resume_ck" CHECK (("shift_templates"."resume_start" IS NULL) = ("shift_templates"."resume_end" IS NULL));