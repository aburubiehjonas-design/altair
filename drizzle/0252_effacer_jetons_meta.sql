-- Audit 60 métiers A-41 (v0.556, MKT-15) : l'envoi WhatsApp par l'API de Meta a été retiré ; ses identifiants (jeton chiffré
-- compris) ne servent plus à rien et sont effacés. Le numéro du bouton « Écrire sur WhatsApp » est gardé.
UPDATE "whatsapp_settings" SET "token_enc" = NULL, "waba_id" = NULL, "phone_number_id" = NULL, "connected_at" = NULL
WHERE "token_enc" IS NOT NULL OR "waba_id" IS NOT NULL OR "phone_number_id" IS NOT NULL;
