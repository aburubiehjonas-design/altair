ALTER TABLE "customers" ADD COLUMN "allergies_consent_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "inspection_shares" ADD COLUMN "work_permits" boolean DEFAULT false NOT NULL;
