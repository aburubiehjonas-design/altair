-- Lot Achats 3 (13/12/2026) : relances des demandes d'avoir.
ALTER TABLE "credit_requests" ADD COLUMN "last_reminded_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "credit_requests" ADD COLUMN "reminder_count" integer DEFAULT 0 NOT NULL;
