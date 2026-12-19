-- Audit Marketing MK-15 (v0.583) : l'envoi WhatsApp payant par l'API de Meta est retiré depuis la v0.477.
-- Les identifiants Meta gardés (jeton chiffré, compte et numéro WhatsApp Business) et l'historique des envois sont effacés.
-- Le numéro du restaurant (bouton « Écrire sur WhatsApp ») et le plafond mensuel restent.
UPDATE "whatsapp_settings" SET "token_enc" = NULL, "waba_id" = NULL, "phone_number_id" = NULL, "connected_at" = NULL WHERE "token_enc" IS NOT NULL OR "waba_id" IS NOT NULL OR "phone_number_id" IS NOT NULL OR "connected_at" IS NOT NULL;--> statement-breakpoint
DELETE FROM "whatsapp_sends";--> statement-breakpoint
-- Audit Marketing MK-12 (v0.583) : miniature WebP des images de Mes fichiers, créée au dépôt (ou au premier affichage).
ALTER TABLE "marketing_files" ADD COLUMN "thumb" bytea;
