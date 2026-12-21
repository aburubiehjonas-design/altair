-- v0.756 (audit Marketing MKA-15, K-523, K-561) : l'envoi automatique WhatsApp par l'API Cloud de Meta est retiré
-- depuis la v0.477 et aucun code ne lit ces colonnes. On efface les identifiants Meta encore enregistrés (jeton chiffré
-- compris) sans changer le schéma : la version en ligne continue de fonctionner pendant la bascule. Seul le numéro du
-- bouton « Écrire sur WhatsApp » (contact_phone) est gardé.
UPDATE "whatsapp_settings"
SET "waba_id" = NULL, "phone_number_id" = NULL, "token_enc" = NULL, "connected_at" = NULL
WHERE "waba_id" IS NOT NULL OR "phone_number_id" IS NOT NULL OR "token_enc" IS NOT NULL OR "connected_at" IS NOT NULL;
