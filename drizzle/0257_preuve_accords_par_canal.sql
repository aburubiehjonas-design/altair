ALTER TABLE "customers" ADD COLUMN "consent_email_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "consent_email_source" text;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "consent_sms_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "consent_sms_source" text;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "consent_whatsapp_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "consent_whatsapp_source" text;--> statement-breakpoint
ALTER TABLE "customers" ADD CONSTRAINT "customers_consent_email_source_ck" CHECK ("customers"."consent_email_source" IS NULL OR "customers"."consent_email_source" IN ('oral', 'ecrit', 'email', 'site', 'desabonnement', 'reservation_en_ligne', 'effacement', 'retrait'));--> statement-breakpoint
ALTER TABLE "customers" ADD CONSTRAINT "customers_consent_sms_source_ck" CHECK ("customers"."consent_sms_source" IS NULL OR "customers"."consent_sms_source" IN ('oral', 'ecrit', 'email', 'site', 'desabonnement', 'reservation_en_ligne', 'effacement', 'retrait'));--> statement-breakpoint
ALTER TABLE "customers" ADD CONSTRAINT "customers_consent_whatsapp_source_ck" CHECK ("customers"."consent_whatsapp_source" IS NULL OR "customers"."consent_whatsapp_source" IN ('oral', 'ecrit', 'email', 'site', 'desabonnement', 'reservation_en_ligne', 'effacement', 'retrait'));--> statement-breakpoint
-- Reprise : chaque accord en cours reçoit la date et l'origine du dernier changement connu (audit Marketing MK-16).
UPDATE "customers" SET "consent_email_at" = "consent_at", "consent_email_source" = "consent_source" WHERE "consent_email" AND "consent_at" IS NOT NULL;--> statement-breakpoint
UPDATE "customers" SET "consent_sms_at" = "consent_at", "consent_sms_source" = "consent_source" WHERE "consent_sms" AND "consent_at" IS NOT NULL;--> statement-breakpoint
UPDATE "customers" SET "consent_whatsapp_at" = "consent_at", "consent_whatsapp_source" = "consent_source" WHERE "consent_whatsapp" AND "consent_at" IS NOT NULL;
